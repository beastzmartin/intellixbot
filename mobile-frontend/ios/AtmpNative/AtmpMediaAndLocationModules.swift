import Foundation
import AVFoundation
import CoreLocation
import React
import UIKit

// MARK: - AtmpCamera (Live Front Camera Only)

@objc(AtmpCamera)
final class AtmpCamera: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
  private var pendingResolve: RCTPromiseResolveBlock?
  private var pendingReject: RCTPromiseRejectBlock?

  @objc static func requiresMainQueueSetup() -> Bool { true }

  @objc func isFrontCameraSupported(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    resolve(UIImagePickerController.isCameraDeviceAvailable(.front))
  }

  @objc func checkPermissionStatus(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    guard UIImagePickerController.isSourceTypeAvailable(.camera),
          UIImagePickerController.isCameraDeviceAvailable(.front) else {
      resolve("unavailable")
      return
    }
    switch AVCaptureDevice.authorizationStatus(for: .video) {
    case .authorized:
      resolve("granted")
    case .notDetermined:
      resolve("prompt")
    case .denied, .restricted:
      resolve("denied")
    @unknown default:
      resolve("denied")
    }
  }

  @objc func captureFrontSelfie(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      guard UIImagePickerController.isSourceTypeAvailable(.camera),
            UIImagePickerController.isCameraDeviceAvailable(.front) else {
        reject("UNSUPPORTED_DEVICE", "Front camera hardware is unavailable on this device.", nil)
        return
      }
      let status = AVCaptureDevice.authorizationStatus(for: .video)
      if status == .denied || status == .restricted {
        reject("PERMISSION_DENIED_PERMANENT", "Camera permission is disabled in iOS Settings.", nil)
        return
      }
      let presentCamera = {
        guard let presenter = RCTPresentedViewController() else {
          reject("RETRYABLE_ERROR", "No active screen available to open camera.", nil)
          return
        }
        guard self.pendingResolve == nil else {
          reject("RETRYABLE_ERROR", "Camera capture already in progress.", nil)
          return
        }
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.cameraDevice = .front
        picker.allowsEditing = false
        picker.delegate = self
        self.pendingResolve = resolve
        self.pendingReject = reject
        presenter.present(picker, animated: true)
      }
      if status == .notDetermined {
        AVCaptureDevice.requestAccess(for: .video) { granted in
          DispatchQueue.main.async {
            if granted { presentCamera() }
            else { reject("PERMISSION_DENIED", "Camera permission is required for live selfie verification.", nil) }
          }
        }
      } else {
        presentCamera()
      }
    }
  }

  func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
    picker.dismiss(animated: true)
    pendingReject?("OPERATION_CANCELED", "Live selfie capture cancelled.", nil)
    pendingResolve = nil
    pendingReject = nil
  }

  func imagePickerController(
    _ picker: UIImagePickerController,
    didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
  ) {
    picker.dismiss(animated: true)
    defer {
      pendingResolve = nil
      pendingReject = nil
    }
    guard let image = info[.originalImage] as? UIImage,
          let data = image.jpegData(compressionQuality: 0.85) else {
      pendingReject?("RETRYABLE_ERROR", "Could not process captured front-camera image.", nil)
      return
    }
    do {
      let dir = FileManager.default.temporaryDirectory.appendingPathComponent("atmp-selfies", isDirectory: true)
      try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
      let fileURL = dir.appendingPathComponent("selfie-\(UUID().uuidString).jpg")
      try data.write(to: fileURL, options: .completeFileProtectionUntilFirstUserAuthentication)
      pendingResolve?([
        "uri": fileURL.absoluteString,
        "fileName": fileURL.lastPathComponent,
        "mimeType": "image/jpeg",
        "width": Int(image.size.width),
        "height": Int(image.size.height),
        "sizeBytes": Double(data.count),
        "captureSource": "LIVE_CAMERA",
      ])
    } catch {
      pendingReject?("RETRYABLE_ERROR", "Unable to store captured selfie: \(error.localizedDescription)", error)
    }
  }
}

// MARK: - AtmpQrScanner (Pure iOS AVFoundation QR Scanner)

@objc(AtmpQrScanner)
final class AtmpQrScanner: NSObject {
  private var scanInProgress = false

  @objc static func requiresMainQueueSetup() -> Bool { true }

  @objc func getCapabilityStatus(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    let hasCamera = AVCaptureDevice.default(for: .video) != nil
    let auth = AVCaptureDevice.authorizationStatus(for: .video)
    let permissionStatus: String
    if !hasCamera {
      permissionStatus = "unavailable"
    } else {
      switch auth {
      case .authorized:
        permissionStatus = "granted"
      case .notDetermined:
        permissionStatus = "prompt"
      case .denied, .restricted:
        permissionStatus = "denied"
      @unknown default:
        permissionStatus = "denied"
      }
    }
    resolve([
      "supported": hasCamera,
      "hasCameraHardware": hasCamera,
      "hasCameraPermission": auth == .authorized,
      "permissionStatus": permissionStatus,
      "hasProposedScannerSdk": true,
      "engine": "AVFoundation",
    ])
  }

  @objc func scanQrCode(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      guard AVCaptureDevice.default(for: .video) != nil else {
        reject("UNSUPPORTED_DEVICE", "Camera hardware is unavailable to scan kiosk QR codes.", nil)
        return
      }
      let status = AVCaptureDevice.authorizationStatus(for: .video)
      if status == .denied || status == .restricted {
        reject("PERMISSION_DENIED_PERMANENT", "Camera permission is disabled in iOS Settings.", nil)
        return
      }
      guard !self.scanInProgress else {
        reject("RETRYABLE_ERROR", "QR scan already in progress.", nil)
        return
      }
      self.scanInProgress = true
      let startScanner = {
        guard let presenter = RCTPresentedViewController() else {
          self.scanInProgress = false
          reject("RETRYABLE_ERROR", "No active screen available to open QR scanner.", nil)
          return
        }
        let vc = AtmpQrViewController(onScanned: { value in
          self.scanInProgress = false
          resolve(["rawValue": value])
        }, onCancel: {
          self.scanInProgress = false
          reject("OPERATION_CANCELED", "QR scan cancelled.", nil)
        }, onError: { code, msg in
          self.scanInProgress = false
          reject(code, msg, nil)
        })
        vc.modalPresentationStyle = .fullScreen
        presenter.present(vc, animated: true)
      }
      if status == .notDetermined {
        AVCaptureDevice.requestAccess(for: .video) { granted in
          DispatchQueue.main.async {
            if granted { startScanner() }
            else {
              self.scanInProgress = false
              reject("PERMISSION_DENIED", "Camera permission is required to scan office QR codes.", nil)
            }
          }
        }
      } else {
        startScanner()
      }
    }
  }
}

private final class AtmpQrViewController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
  private let session = AVCaptureSession()
  private var previewLayer: AVCaptureVideoPreviewLayer?
  private var settled = false
  private let onScanned: (String) -> Void
  private let onCancel: () -> Void
  private let onError: (String, String) -> Void

  init(
    onScanned: @escaping (String) -> Void,
    onCancel: @escaping () -> Void,
    onError: @escaping (String, String) -> Void
  ) {
    self.onScanned = onScanned
    self.onCancel = onCancel
    self.onError = onError
    super.init(nibName: nil, bundle: nil)
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) not supported") }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .black

    guard let device = AVCaptureDevice.default(for: .video),
          let input = try? AVCaptureDeviceInput(device: device),
          session.canAddInput(input) else {
      dismiss(animated: true) { self.onError("UNSUPPORTED_DEVICE", "Camera input unavailable.") }
      return
    }
    session.addInput(input)

    let output = AVCaptureMetadataOutput()
    guard session.canAddOutput(output) else {
      dismiss(animated: true) { self.onError("UNSUPPORTED_DEVICE", "QR metadata scanner unavailable.") }
      return
    }
    session.addOutput(output)
    output.setMetadataObjectsDelegate(self, queue: DispatchQueue.main)
    output.metadataObjectTypes = [.qr]

    let layer = AVCaptureVideoPreviewLayer(session: session)
    layer.frame = view.bounds
    layer.videoGravity = .resizeAspectFill
    view.layer.addSublayer(layer)
    previewLayer = layer

    let cancelBtn = UIButton(type: .system)
    cancelBtn.setTitle("Cancel", for: .normal)
    cancelBtn.setTitleColor(.white, for: .normal)
    cancelBtn.backgroundColor = UIColor.black.withAlphaComponent(0.6)
    cancelBtn.layer.cornerRadius = 8
    cancelBtn.translatesAutoresizingMaskIntoConstraints = false
    cancelBtn.addTarget(self, action: #selector(handleCancel), for: .touchUpInside)
    view.addSubview(cancelBtn)
    NSLayoutConstraint.activate([
      cancelBtn.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 16),
      cancelBtn.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -16),
      cancelBtn.widthAnchor.constraint(equalToConstant: 84),
      cancelBtn.heightAnchor.constraint(equalToConstant: 40),
    ])

    DispatchQueue.global(qos: .userInitiated).async { self.session.startRunning() }
  }

  override func viewWillDisappear(_ animated: Bool) {
    super.viewWillDisappear(animated)
    if session.isRunning { session.stopRunning() }
  }

  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    if !settled && isBeingDismissed {
      settled = true
      onCancel()
    }
  }

  @objc private func handleCancel() {
    guard !settled else { return }
    settled = true
    dismiss(animated: true) { self.onCancel() }
  }

  func metadataOutput(
    _ output: AVCaptureMetadataOutput,
    didOutput metadataObjects: [AVMetadataObject],
    from connection: AVCaptureConnection
  ) {
    guard !settled,
          let obj = metadataObjects.first as? AVMetadataMachineReadableCodeObject,
          let raw = obj.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines),
          !raw.isEmpty else { return }
    settled = true
    session.stopRunning()
    dismiss(animated: true) { self.onScanned(raw) }
  }
}

// MARK: - AtmpLocation (Foreground GPS + Disclosure-Gated Background Tracking)

@objc(AtmpLocation)
final class AtmpLocation: RCTEventEmitter, CLLocationManagerDelegate {
  private let manager = CLLocationManager()
  private var permResolve: RCTPromiseResolveBlock?
  private var fixResolve: RCTPromiseResolveBlock?
  private var fixReject: RCTPromiseRejectBlock?
  private var fixTimeoutWork: DispatchWorkItem?
  private var maxAgeMs: Double = 0
  private var isBackgroundTracking = false
  private var hasListeners = false

  override init() {
    super.init()
    manager.delegate = self
    manager.desiredAccuracy = kCLLocationAccuracyBest
  }

  override static func requiresMainQueueSetup() -> Bool { true }
  override func supportedEvents() -> [String]! { ["AtmpLocationUpdate"] }
  override func startObserving() { hasListeners = true }
  override func stopObserving() { hasListeners = false }

  @objc func checkPermissionStatus(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      guard CLLocationManager.locationServicesEnabled() else {
        resolve("services_off")
        return
      }
      switch self.manager.authorizationStatus {
      case .authorizedWhenInUse, .authorizedAlways:
        if #available(iOS 14.0, *), self.manager.accuracyAuthorization == .reducedAccuracy {
          resolve("approximate")
        } else {
          resolve("granted")
        }
      case .notDetermined:
        resolve("prompt")
      default:
        resolve("denied")
      }
    }
  }

  @objc func requestPermission(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      guard CLLocationManager.locationServicesEnabled() else {
        resolve("services_off")
        return
      }
      let status = self.manager.authorizationStatus
      switch status {
      case .authorizedWhenInUse, .authorizedAlways:
        if #available(iOS 14.0, *), self.manager.accuracyAuthorization == .reducedAccuracy {
          resolve("approximate")
        } else {
          resolve("granted")
        }
      case .notDetermined:
        self.permResolve = resolve
        self.manager.requestWhenInUseAuthorization()
      default:
        resolve("denied")
      }
    }
  }

  @objc func requestBackgroundPermission(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      let status = self.manager.authorizationStatus
      if status == .authorizedAlways {
        resolve("granted")
        return
      }
      if status == .authorizedWhenInUse || status == .notDetermined {
        self.permResolve = resolve
        self.manager.requestAlwaysAuthorization()
        return
      }
      resolve("denied")
    }
  }

  @objc func openSettings(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      guard let url = URL(string: UIApplication.openSettingsURLString) else {
        resolve(false)
        return
      }
      UIApplication.shared.open(url) { ok in resolve(ok) }
    }
  }

  @objc func getCurrentPosition(
    _ options: NSDictionary?,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      guard CLLocationManager.locationServicesEnabled() else {
        reject("SERVICE_DISABLED", "Location services are disabled.", nil)
        return
      }
      let status = self.manager.authorizationStatus
      guard status == .authorizedWhenInUse || status == .authorizedAlways else {
        let code = (status == .denied || status == .restricted) ? "PERMISSION_DENIED_PERMANENT" : "PERMISSION_DENIED"
        reject(code, "Location permission is required.", nil)
        return
      }
      let timeoutMs = (options?["timeoutMs"] as? NSNumber)?.doubleValue ?? 10000
      self.maxAgeMs = (options?["maximumAgeMs"] as? NSNumber)?.doubleValue ?? 0
      self.fixResolve = resolve
      self.fixReject = reject
      self.fixTimeoutWork?.cancel()
      let work = DispatchWorkItem { [weak self] in
        guard let self = self, let rej = self.fixReject else { return }
        self.fixResolve = nil
        self.fixReject = nil
        rej("RETRYABLE_ERROR", "Timed out waiting for a fresh GPS fix.", nil)
      }
      self.fixTimeoutWork = work
      DispatchQueue.main.asyncAfter(deadline: .now() + max(1.5, timeoutMs / 1000.0), execute: work)
      self.manager.requestLocation()
    }
  }

  @objc func startBackgroundTracking(
    _ options: NSDictionary?,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      let disclosure = (options?["disclosureAccepted"] as? Bool) ?? false
      let authorized = (options?["trackingAuthorized"] as? Bool) ?? false
      guard disclosure && authorized else {
        reject("CONSENT_REQUIRED", "Workspace tracking disclosure and active policy required before background location starts.", nil)
        return
      }
      guard self.manager.authorizationStatus == .authorizedAlways else {
        reject("PERMISSION_DENIED", "Always location authorization required for background workspace tracking.", nil)
        return
      }
      self.manager.allowsBackgroundLocationUpdates = true
      self.manager.showsBackgroundLocationIndicator = true
      self.manager.pausesLocationUpdatesAutomatically = false
      self.manager.distanceFilter = 15
      self.isBackgroundTracking = true
      self.manager.startUpdatingLocation()
      resolve(true)
    }
  }

  @objc func stopBackgroundTracking(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      self.isBackgroundTracking = false
      self.manager.stopUpdatingLocation()
      self.manager.allowsBackgroundLocationUpdates = false
      resolve(true)
    }
  }

  func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
    guard let res = permResolve else { return }
    let s = manager.authorizationStatus
    if s == .notDetermined { return }
    permResolve = nil
    if s == .authorizedAlways || s == .authorizedWhenInUse {
      if #available(iOS 14.0, *), manager.accuracyAuthorization == .reducedAccuracy {
        res("approximate")
      } else {
        res("granted")
      }
    } else {
      res("denied")
    }
  }

  func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
    guard let loc = locations.last, loc.horizontalAccuracy >= 0 else { return }
    let ageMs = max(0, Date().timeIntervalSince(loc.timestamp) * 1000.0)
    var isSimulated = false
    if #available(iOS 15.0, *) {
      isSimulated = loc.sourceInformation?.isSimulatedBySoftware ?? false
    }
    var isApprox = false
    if #available(iOS 14.0, *) {
      isApprox = manager.accuracyAuthorization == .reducedAccuracy
    }
    let payload: [String: Any] = [
      "latitude": loc.coordinate.latitude,
      "longitude": loc.coordinate.longitude,
      "accuracy": loc.horizontalAccuracy,
      "timestamp": loc.timestamp.timeIntervalSince1970 * 1000.0,
      "isMocked": isSimulated,
      "isApproximate": isApprox,
    ]
    if let res = fixResolve, (maxAgeMs > 0 || ageMs <= 15000.0) {
      fixTimeoutWork?.cancel()
      fixResolve = nil
      fixReject = nil
      res(payload)
    }
    if isBackgroundTracking && hasListeners {
      sendEvent(withName: "AtmpLocationUpdate", body: payload)
    }
  }

  func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
    if let rej = fixReject {
      fixTimeoutWork?.cancel()
      fixResolve = nil
      fixReject = nil
      rej("RETRYABLE_ERROR", "Unable to read location: \(error.localizedDescription)", error)
    }
  }
}
