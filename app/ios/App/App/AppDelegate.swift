import UIKit
import Capacitor
import PushKit
import CallKit
import WebKit
import AVFoundation

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Ligações: PushKit (VoIP) + CallKit — a ligação toca como chamada de telefone mesmo com o app fechado
        BasherCalls.shared.start()
        return true
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        BasherCalls.shared.flushToJS()
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration",
                                          sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }

    // MARK: - Push Notifications (required for Capacitor)

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }
}

// MARK: - Ligações (PushKit + CallKit)
//
// 1. O servidor manda um push VoIP { call_id, caller, kind, conversation_id }.
// 2. O iOS acorda o app e mostramos a tela de chamada nativa (CallKit) na hora.
// 3. Atender/recusar vai para o JavaScript (evento "basher:callkit"), que entra na chamada WebRTC.
// 4. Quando a chamada termina no app, o JS avisa por window.webkit.messageHandlers.basherCall.
final class BasherCalls: NSObject, PKPushRegistryDelegate, CXProviderDelegate, WKScriptMessageHandler {
    static let shared = BasherCalls()

    private var registry: PKPushRegistry?
    private let provider: CXProvider
    private let controller = CXCallController()
    private var voipToken: String?
    private var pending: [[String: Any]] = []   // eventos esperando o JS ficar pronto
    private var calls: [UUID: String] = [:]     // UUID do CallKit → id da chamada no banco
    private weak var attachedWebView: WKWebView?

    override init() {
        let config = CXProviderConfiguration()
        config.supportsVideo = true
        config.maximumCallsPerCallGroup = 1
        config.maximumCallGroups = 1
        config.supportedHandleTypes = [.generic]
        config.includesCallsInRecents = false
        provider = CXProvider(configuration: config)
        super.init()
        provider.setDelegate(self, queue: nil)
    }

    func start() {
        let r = PKPushRegistry(queue: .main)
        r.delegate = self
        r.desiredPushTypes = [.voIP]
        registry = r
    }

    // MARK: JS <-> nativo

    private var bridgeVC: CAPBridgeViewController? {
        for scene in UIApplication.shared.connectedScenes {
            guard let ws = scene as? UIWindowScene else { continue }
            for w in ws.windows {
                if let vc = w.rootViewController as? CAPBridgeViewController { return vc }
            }
        }
        return nil
    }

    private func attachToWebView() {
        guard let web = bridgeVC?.webView, web !== attachedWebView else { return }
        let ucc = web.configuration.userContentController
        ucc.removeScriptMessageHandler(forName: "basherCall")
        ucc.add(self, name: "basherCall")
        attachedWebView = web
    }

    private func emit(_ data: [String: Any]) {
        pending.append(data)
        flushToJS()
    }

    func flushToJS() {
        DispatchQueue.main.async {
            guard let bridge = self.bridgeVC?.bridge else { return }
            self.attachToWebView()
            var events = self.pending
            if let t = self.voipToken { events.insert(["evt": "token", "token": t], at: 0) }
            self.pending.removeAll()
            for e in events {
                if let json = try? JSONSerialization.data(withJSONObject: e),
                   let str = String(data: json, encoding: .utf8) {
                    bridge.triggerWindowJSEvent(eventName: "basher:callkit", data: str)
                }
            }
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let action = body["action"] as? String else { return }
        if action == "sync" {
            flushToJS()
        } else if action == "end" {
            if let callId = body["callId"] as? String { endCall(callId: callId) } else { endAll() }
        }
    }

    // MARK: PushKit

    func pushRegistry(_ registry: PKPushRegistry, didUpdate pushCredentials: PKPushCredentials, for type: PKPushType) {
        voipToken = pushCredentials.token.map { String(format: "%02x", $0) }.joined()
        flushToJS()
    }

    func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
        voipToken = nil
    }

    func pushRegistry(_ registry: PKPushRegistry, didReceiveIncomingPushWith payload: PKPushPayload,
                      for type: PKPushType, completion: @escaping () -> Void) {
        let d = payload.dictionaryPayload
        let callId = (d["call_id"] as? String) ?? UUID().uuidString
        let caller = (d["caller"] as? String) ?? "Basher"
        let video = (d["kind"] as? String) == "video"
        let convId = (d["conversation_id"] as? String) ?? ""
        let uuid = UUID(uuidString: callId) ?? UUID()
        calls[uuid] = callId

        // A Apple exige mostrar a chamada no CallKit para TODO push VoIP recebido.
        let update = CXCallUpdate()
        update.remoteHandle = CXHandle(type: .generic, value: caller)
        update.localizedCallerName = caller
        update.hasVideo = video
        update.supportsHolding = false
        update.supportsGrouping = false
        update.supportsUngrouping = false
        update.supportsDTMF = false
        provider.reportNewIncomingCall(with: uuid, update: update) { _ in
            completion()
        }
        emit(["evt": "incoming", "callId": callId, "conversationId": convId, "kind": video ? "video" : "audio"])

        // ninguém atendeu em 45 s → some da tela
        DispatchQueue.main.asyncAfter(deadline: .now() + 45) { [weak self] in
            guard let self = self, self.calls[uuid] != nil else { return }
            self.provider.reportCall(with: uuid, endedAt: Date(), reason: .unanswered)
            self.calls.removeValue(forKey: uuid)
        }
    }

    // MARK: CallKit

    func providerDidReset(_ provider: CXProvider) {
        calls.removeAll()
    }

    func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
        if let callId = calls[action.callUUID] {
            emit(["evt": "answer", "callId": callId])
        }
        action.fulfill()
    }

    func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        if let callId = calls[action.callUUID] {
            emit(["evt": "end", "callId": callId])
        }
        calls.removeValue(forKey: action.callUUID)
        action.fulfill()
    }

    func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {}
    func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {}

    private func endCall(callId: String) {
        guard let uuid = calls.first(where: { $0.value == callId })?.key else { return }
        calls.removeValue(forKey: uuid)
        controller.request(CXTransaction(action: CXEndCallAction(call: uuid))) { _ in }
    }

    private func endAll() {
        for uuid in calls.keys {
            controller.request(CXTransaction(action: CXEndCallAction(call: uuid))) { _ in }
        }
        calls.removeAll()
    }
}
