import Foundation
import GoogleSignIn
import React
import UIKit

// MARK: - AtmpGoogleIdentity (nonce-bound Google sign-in)

/// `@react-native-google-signin/google-signin` (free edition) never forwards a nonce, so its ID tokens fail the
/// backend's single-use nonce check from `POST /auth/google/native/start`. GoogleSignIn 7.1+ (already pulled in
/// by that package's pod, `~> 7.1`) accepts a nonce and signs it into the ID token. Only the ID token is
/// returned; nothing is logged.
@objc(AtmpGoogleIdentity)
final class AtmpGoogleIdentity: NSObject {
  private var inFlight = false

  @objc static func requiresMainQueueSetup() -> Bool { true }

  @objc func signInWithNonce(
    _ webClientId: String,
    iosClientId: String?,
    nonce: String,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      guard !webClientId.isEmpty, nonce.count >= 16, nonce.count <= 512 else {
        reject("INVALID_ARGUMENT", "Google sign-in was started without a valid client id or nonce.", nil)
        return
      }
      guard let presenter = RCTPresentedViewController() else {
        reject("RETRYABLE_ERROR", "Google sign-in needs the app in the foreground.", nil)
        return
      }
      guard !self.inFlight else {
        reject("RETRYABLE_ERROR", "Google sign-in is already open.", nil)
        return
      }

      if GIDSignIn.sharedInstance.configuration == nil {
        let plistClientId = Bundle.main.object(forInfoDictionaryKey: "GIDClientID") as? String
        guard let clientId = (iosClientId?.isEmpty == false ? iosClientId : plistClientId), !clientId.isEmpty else {
          reject("UNSUPPORTED_DEVICE", "Google sign-in is not set up for this iOS build.", nil)
          return
        }
        GIDSignIn.sharedInstance.configuration = GIDConfiguration(clientID: clientId, serverClientID: webClientId)
      }

      self.inFlight = true
      GIDSignIn.sharedInstance.signIn(
        withPresenting: presenter,
        hint: nil,
        additionalScopes: nil,
        nonce: nonce
      ) { result, error in
        self.inFlight = false
        if let error = error as NSError? {
          if error.domain == kGIDSignInErrorDomain && error.code == GIDSignInError.canceled.rawValue {
            resolve(nil)
          } else {
            reject("RETRYABLE_ERROR", "Google sign-in did not complete. Please try again.", nil)
          }
          return
        }
        guard let token = result?.user.idToken?.tokenString, !token.isEmpty else {
          reject("RETRYABLE_ERROR", "Google returned no sign-in token.", nil)
          return
        }
        resolve(["idToken": token])
      }
    }
  }
}
