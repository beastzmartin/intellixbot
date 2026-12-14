import Foundation
import AVFoundation
import Speech
import React

// MARK: - AtmpAudioRecorder

@objc(AtmpAudioRecorder)
final class AtmpAudioRecorder: NSObject, AVAudioRecorderDelegate {
  private var recorder: AVAudioRecorder?
  private var outputURL: URL?
  private var state: String = "idle"

  @objc static func requiresMainQueueSetup() -> Bool { false }

  @objc func getState(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    resolve(state)
  }

  @objc func hasPermission(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    resolve(AVAudioSession.sharedInstance().recordPermission == .granted)
  }

  @objc func startRecording(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    let session = AVAudioSession.sharedInstance()
    let perm = session.recordPermission
    if perm == .denied {
      reject("PERMISSION_DENIED_PERMANENT", "Microphone permission is denied in iOS Settings.", nil)
      return
    }
    let proceed = {
      do {
        try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker])
        try session.setActive(true)
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("atmp-audio", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let fileURL = dir.appendingPathComponent("voice-\(UUID().uuidString).m4a")
        let settings: [String: Any] = [
          AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
          AVSampleRateKey: 16000,
          AVNumberOfChannelsKey: 1,
          AVEncoderAudioQualityKey: AVAudioQuality.medium.rawValue,
        ]
        let rec = try AVAudioRecorder(url: fileURL, settings: settings)
        rec.delegate = self
        rec.prepareToRecord()
        guard rec.record() else {
          reject("RETRYABLE_ERROR", "Unable to start audio capture.", nil)
          return
        }
        self.recorder = rec
        self.outputURL = fileURL
        self.state = "recording"
        resolve(nil)
      } catch {
        reject("RETRYABLE_ERROR", "Unable to start recording: \(error.localizedDescription)", error)
      }
    }
    if perm == .undetermined {
      session.requestRecordPermission { granted in
        DispatchQueue.main.async {
          if granted {
            proceed()
          } else {
            reject("PERMISSION_DENIED", "Microphone permission is required to record voice notes.", nil)
          }
        }
      }
    } else {
      DispatchQueue.main.async(execute: proceed)
    }
  }

  @objc func pauseRecording(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    recorder?.pause()
    if state == "recording" { state = "paused" }
    resolve(nil)
  }

  @objc func resumeRecording(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    recorder?.record()
    if state == "paused" { state = "recording" }
    resolve(nil)
  }

  @objc func stopRecording(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    guard let rec = recorder, let url = outputURL else {
      reject("RETRYABLE_ERROR", "No active recording session.", nil)
      return
    }
    let duration = max(1, Int(round(rec.currentTime)))
    rec.stop()
    recorder = nil
    state = "idle"

    let attrs = try? FileManager.default.attributesOfItem(atPath: url.path)
    let sizeBytes = (attrs?[.size] as? NSNumber)?.doubleValue ?? 0
    if sizeBytes <= 0 {
      try? FileManager.default.removeItem(at: url)
      outputURL = nil
      reject("RETRYABLE_ERROR", "Recorded audio file is empty.", nil)
      return
    }
    outputURL = nil
    resolve([
      "uri": url.absoluteString,
      "fileName": url.lastPathComponent,
      "mimeType": "audio/m4a",
      "durationSeconds": duration,
      "sizeBytes": sizeBytes,
    ])
  }

  @objc func cancelRecording(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    recorder?.stop()
    recorder = nil
    state = "idle"
    if let url = outputURL {
      try? FileManager.default.removeItem(at: url)
      outputURL = nil
    }
    resolve(nil)
  }
}

// MARK: - AtmpAudioPlayer

@objc(AtmpAudioPlayer)
final class AtmpAudioPlayer: RCTEventEmitter {
  private var player: AVPlayer?
  private var timeObserver: Any?
  private var endObserver: NSObjectProtocol?
  private var currentUrl: String?
  private var hasListeners = false

  override static func requiresMainQueueSetup() -> Bool { true }

  override func supportedEvents() -> [String]! { ["AtmpAudioPlayerEvent"] }
  override func startObserving() { hasListeners = true }
  override func stopObserving() { hasListeners = false }

  @objc func play(
    _ urlString: String,
    authHeader: String,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      guard let url = URL(string: urlString), ["http", "https"].contains(url.scheme?.lowercased() ?? "") else {
        reject("UNSUPPORTED_DEVICE", "Unsupported audio URL.", nil)
        return
      }
      if let existing = self.player, self.currentUrl == urlString {
        existing.play()
        self.emit(status: "playing")
        resolve(nil)
        return
      }
      self.stopInternal()
      try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
      try? AVAudioSession.sharedInstance().setActive(true)

      let headers = authHeader.isEmpty ? [:] : ["Authorization": authHeader]
      let asset = AVURLAsset(url: url, options: ["AVURLAssetHTTPHeaderFieldsKey": headers])
      let item = AVPlayerItem(asset: asset)
      let avPlayer = AVPlayer(playerItem: item)
      self.player = avPlayer
      self.currentUrl = urlString

      self.endObserver = NotificationCenter.default.addObserver(
        forName: .AVPlayerItemDidPlayToEndTime,
        object: item,
        queue: .main
      ) { [weak self] _ in
        self?.player?.seek(to: .zero)
        self?.emit(status: "idle", position: 0)
      }

      self.timeObserver = avPlayer.addPeriodicTimeObserver(
        forInterval: CMTime(seconds: 0.5, preferredTimescale: 600),
        queue: .main
      ) { [weak self] _ in
        self?.emit(status: "playing")
      }
      avPlayer.play()
      self.emit(status: "playing", position: 0)
      resolve(nil)
    }
  }

  @objc func pause(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      self.player?.pause()
      self.emit(status: "paused")
      resolve(nil)
    }
  }

  @objc func seekTo(
    _ seconds: Double,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      let target = CMTime(seconds: max(0, seconds), preferredTimescale: 600)
      self.player?.seek(to: target)
      resolve(nil)
    }
  }

  @objc func stop(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      self.stopInternal()
      resolve(nil)
    }
  }

  private func stopInternal() {
    if let obs = timeObserver {
      player?.removeTimeObserver(obs)
      timeObserver = nil
    }
    if let end = endObserver {
      NotificationCenter.default.removeObserver(end)
      endObserver = nil
    }
    player?.pause()
    player = nil
    currentUrl = nil
  }

  private func emit(status: String, position: Int? = nil) {
    guard hasListeners else { return }
    let cur = position ?? Int(player?.currentTime().seconds.rounded(.down) ?? 0)
    let rawDur = player?.currentItem?.duration.seconds ?? 0
    let dur = rawDur.isFinite && rawDur > 0 ? Int(rawDur.rounded()) : 0
    sendEvent(withName: "AtmpAudioPlayerEvent", body: [
      "status": status,
      "positionSeconds": max(0, cur),
      "durationSeconds": max(0, dur),
    ])
  }
}

// MARK: - AtmpSpeechRecognizer

@objc(AtmpSpeechRecognizer)
final class AtmpSpeechRecognizer: RCTEventEmitter {
  private var speechRecognizer: SFSpeechRecognizer?
  private var recognitionTask: SFSpeechRecognitionTask?
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private let audioEngine = AVAudioEngine()
  private var hasListeners = false

  override static func requiresMainQueueSetup() -> Bool { true }
  override func supportedEvents() -> [String]! { ["AtmpSpeechEvent"] }
  override func startObserving() { hasListeners = true }
  override func stopObserving() { hasListeners = false }

  @objc func isAvailable(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    resolve(SFSpeechRecognizer()?.isAvailable ?? false)
  }

  @objc func startListening(
    _ languageTag: String?,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    SFSpeechRecognizer.requestAuthorization { auth in
      DispatchQueue.main.async {
        guard auth == .authorized else {
          let code = (auth == .denied) ? "PERMISSION_DENIED_PERMANENT" : "PERMISSION_DENIED"
          reject(code, "Speech recognition permission is required in iOS Settings.", nil)
          return
        }
        let session = AVAudioSession.sharedInstance()
        session.requestRecordPermission { micGranted in
          DispatchQueue.main.async {
            guard micGranted else {
              reject("PERMISSION_DENIED", "Microphone permission is required for live voice transcription.", nil)
              return
            }
            let locale = (languageTag != nil && !languageTag!.isEmpty && languageTag != "auto")
              ? Locale(identifier: languageTag!)
              : Locale.current
            guard let sr = SFSpeechRecognizer(locale: locale), sr.isAvailable else {
              reject("UNSUPPORTED_DEVICE", "Speech recognition is unavailable on this device for \(locale.identifier).", nil)
              return
            }
            self.stopInternal()
            do {
              try session.setCategory(.record, mode: .measurement, options: .duckOthers)
              try session.setActive(true, options: .notifyOthersOnDeactivation)
              let req = SFSpeechAudioBufferRecognitionRequest()
              req.shouldReportPartialResults = true
              self.speechRecognizer = sr
              self.request = req

              let inputNode = self.audioEngine.inputNode
              let format = inputNode.outputFormat(forBus: 0)
              inputNode.installTap(onBus: 0, bufferSize: 1024, format: format) { buf, _ in
                req.append(buf)
              }
              self.audioEngine.prepare()
              try self.audioEngine.start()
              if self.hasListeners {
                self.sendEvent(withName: "AtmpSpeechEvent", body: ["type": "ready"])
              }

              self.recognitionTask = sr.recognitionTask(with: req) { [weak self] result, err in
                guard let self = self else { return }
                if let result = result {
                  let text = result.bestTranscription.formattedString
                  if self.hasListeners {
                    self.sendEvent(
                      withName: "AtmpSpeechEvent",
                      body: ["type": result.isFinal ? "final" : "partial", "text": text]
                    )
                  }
                }
                if let err = err {
                  if self.hasListeners {
                    self.sendEvent(
                      withName: "AtmpSpeechEvent",
                      body: ["type": "error", "code": "RETRYABLE_ERROR", "message": err.localizedDescription]
                    )
                  }
                  self.stopInternal()
                }
              }
              resolve(nil)
            } catch {
              self.stopInternal()
              reject("RETRYABLE_ERROR", "Live transcription failed to start: \(error.localizedDescription)", error)
            }
          }
        }
      }
    }
  }

  @objc func stopListening(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      self.audioEngine.stop()
      self.request?.endAudio()
      resolve(nil)
    }
  }

  @objc func cancelListening(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      self.stopInternal()
      resolve(nil)
    }
  }

  private func stopInternal() {
    if audioEngine.isRunning {
      audioEngine.stop()
    }
    audioEngine.inputNode.removeTap(onBus: 0)
    request?.endAudio()
    recognitionTask?.cancel()
    recognitionTask = nil
    request = nil
  }
}
