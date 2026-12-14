import Foundation
import QuickLook
import React
import UIKit
import UniformTypeIdentifiers
import UserNotifications

// MARK: - AtmpDocumentPicker (UIDocumentPickerViewController)

@objc(AtmpDocumentPicker)
final class AtmpDocumentPicker: NSObject, UIDocumentPickerDelegate {
  private var pendingResolve: RCTPromiseResolveBlock?
  private var pendingReject: RCTPromiseRejectBlock?

  @objc static func requiresMainQueueSetup() -> Bool { true }

  @objc func pickDocument(
    _ mimeTypes: [String]?,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      guard let presenter = RCTPresentedViewController() else {
        reject("RETRYABLE_ERROR", "No active view controller available for document picker.", nil)
        return
      }
      guard self.pendingResolve == nil else {
        reject("RETRYABLE_ERROR", "File picker is already open.", nil)
        return
      }
      var contentTypes: [UTType] = [.item]
      if let mimes = mimeTypes, !mimes.isEmpty, !mimes.contains("*/*") {
        let mapped = mimes.compactMap { UTType(mimeType: $0) }
        if !mapped.isEmpty { contentTypes = mapped }
      }
      let picker = UIDocumentPickerViewController(forOpeningContentTypes: contentTypes, asCopy: true)
      picker.delegate = self
      picker.allowsMultipleSelection = false
      self.pendingResolve = resolve
      self.pendingReject = reject
      presenter.present(picker, animated: true)
    }
  }

  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    pendingReject?("OPERATION_CANCELED", "File selection cancelled.", nil)
    pendingResolve = nil
    pendingReject = nil
  }

  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    defer {
      pendingResolve = nil
      pendingReject = nil
    }
    guard let url = urls.first else {
      pendingReject?("OPERATION_CANCELED", "No file selected.", nil)
      return
    }
    let attrs = try? FileManager.default.attributesOfItem(atPath: url.path)
    let size = (attrs?[.size] as? NSNumber)?.doubleValue ?? 0
    let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
    pendingResolve?([
      "uri": url.absoluteString,
      "name": url.lastPathComponent,
      "mimeType": mime,
      "size": size,
    ])
  }
}

// MARK: - AtmpDocumentViewer (Bearer Stream + QuickLook Preview)

@objc(AtmpDocumentViewer)
final class AtmpDocumentViewer: NSObject, QLPreviewControllerDataSource {
  private var previewURL: URL?

  @objc static func requiresMainQueueSetup() -> Bool { true }

  @objc func openAuthenticatedDocument(
    _ urlString: String,
    authHeader: String,
    fileName: String,
    mimeType: String,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    guard let url = URL(string: urlString), ["http", "https"].contains(url.scheme?.lowercased() ?? "") else {
      reject("UNSUPPORTED_DEVICE", "Invalid document URL.", nil)
      return
    }
    var request = URLRequest(url: url, timeoutInterval: 20)
    if !authHeader.isEmpty {
      request.setValue(authHeader, forHTTPHeaderField: "Authorization")
    }
    URLSession.shared.dataTask(with: request) { data, response, err in
      if let err = err {
        reject("RETRYABLE_ERROR", "Document download failed: \(err.localizedDescription)", err)
        return
      }
      guard let http = response as? HTTPURLResponse else {
        reject("RETRYABLE_ERROR", "Invalid server response.", nil)
        return
      }
      if http.statusCode == 401 || http.statusCode == 403 {
        reject("PERMISSION_DENIED", "You are not authorized to view this document.", nil)
        return
      }
      guard (200...299).contains(http.statusCode), let data = data else {
        reject("RETRYABLE_ERROR", "Server returned HTTP \(http.statusCode).", nil)
        return
      }
      let safeName = fileName.isEmpty ? "document.pdf" : fileName
      let dir = FileManager.default.temporaryDirectory.appendingPathComponent("atmp-docs", isDirectory: true)
      try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
      let localURL = dir.appendingPathComponent("\(UUID().uuidString)-\(safeName)")
      do {
        try data.write(to: localURL, options: .completeFileProtectionUntilFirstUserAuthentication)
        DispatchQueue.main.async {
          guard let presenter = RCTPresentedViewController() else {
            reject("RETRYABLE_ERROR", "Unable to present QuickLook preview.", nil)
            return
          }
          self.previewURL = localURL
          let ql = QLPreviewController()
          ql.dataSource = self
          presenter.present(ql, animated: true) { resolve(true) }
        }
      } catch {
        reject("RETRYABLE_ERROR", "Failed storing downloaded document: \(error.localizedDescription)", error)
      }
    }.resume()
  }

  func numberOfPreviewItems(in controller: QLPreviewController) -> Int {
    return previewURL == nil ? 0 : 1
  }

  func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
    return (previewURL ?? URL(fileURLWithPath: "")) as NSURL
  }
}

// MARK: - AtmpPush (UNUserNotificationCenter Permissions + APNs Status)

@objc(AtmpPush)
final class AtmpPush: RCTEventEmitter {
  private var hasListeners = false
  private var apnsObserver: NSObjectProtocol?
  private static var latestApnsToken: String?

  override init() {
    super.init()
    apnsObserver = NotificationCenter.default.addObserver(
      forName: Notification.Name("AtmpApnsTokenReceived"),
      object: nil,
      queue: .main
    ) { [weak self] note in
      guard let data = note.object as? Data else { return }
      let hex = data.map { String(format: "%02.2hhx", $0) }.joined()
      AtmpPush.latestApnsToken = hex
      if self?.hasListeners == true {
        self?.sendEvent(withName: "tokenRefresh", body: ["provider": "APNS", "token": hex])
      }
    }
  }

  deinit {
    if let observer = apnsObserver {
      NotificationCenter.default.removeObserver(observer)
    }
  }

  override static func requiresMainQueueSetup() -> Bool { true }
  override func supportedEvents() -> [String]! { ["tokenRefresh", "notificationOpened"] }
  override func startObserving() { hasListeners = true }
  override func stopObserving() { hasListeners = false }

  @objc static func handleApnsToken(_ deviceToken: Data) {
    latestApnsToken = deviceToken.map { String(format: "%02.2hhx", $0) }.joined()
    NotificationCenter.default.post(name: Notification.Name("AtmpApnsTokenReceived"), object: deviceToken)
  }

  @objc func permissionStatus(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    UNUserNotificationCenter.current().getNotificationSettings { settings in
      switch settings.authorizationStatus {
      case .authorized, .provisional, .ephemeral:
        resolve("granted")
      case .denied:
        resolve("blocked")
      case .notDetermined:
        resolve("not-determined")
      @unknown default:
        resolve("not-determined")
      }
    }
  }

  @objc func requestPermission(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .badge, .sound]) { granted, _ in
      DispatchQueue.main.async {
        if granted {
          UIApplication.shared.registerForRemoteNotifications()
          resolve("granted")
        } else {
          resolve("denied")
        }
      }
    }
  }

  @objc func getToken(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    guard let token = AtmpPush.latestApnsToken, !token.isEmpty else {
      reject(
        "MISSING_PROPOSED_SDK",
        "APNs device token unavailable (requires Apple Developer provisioning + AppDelegate didRegisterForRemoteNotificationsWithDeviceToken forwarding, or PROPOSED @react-native-firebase/messaging + GoogleService-Info.plist).",
        nil
      )
      return
    }
    resolve(["provider": "APNS", "token": token])
  }

  @objc func getInitialNotification(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    resolve(nil)
  }
}

// MARK: - AtmpScreenPrivacy (App Switcher Protection Overlay)

@objc(AtmpScreenPrivacy)
final class AtmpScreenPrivacy: NSObject {
  private var shieldEnabled = false
  private weak var blurView: UIVisualEffectView?
  private var observers: [NSObjectProtocol] = []

  @objc static func requiresMainQueueSetup() -> Bool { true }

  @objc func enable(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      self.shieldEnabled = true
      self.installObserversIfNeeded()
      resolve(true)
    }
  }

  @objc func disable(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      self.shieldEnabled = false
      self.blurView?.removeFromSuperview()
      self.blurView = nil
      resolve(true)
    }
  }

  private func installObserversIfNeeded() {
    guard observers.isEmpty else { return }
    let resign = NotificationCenter.default.addObserver(
      forName: UIApplication.willResignActiveNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      guard let self = self, self.shieldEnabled,
            let win = UIApplication.shared.windows.first(where: { $0.isKeyWindow }) else { return }
      if self.blurView == nil {
        let blur = UIVisualEffectView(effect: UIBlurEffect(style: .regular))
        blur.frame = win.bounds
        blur.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        win.addSubview(blur)
        self.blurView = blur
      }
    }
    let active = NotificationCenter.default.addObserver(
      forName: UIApplication.didBecomeActiveNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      self?.blurView?.removeFromSuperview()
      self?.blurView = nil
    }
    observers = [resign, active]
  }
}
