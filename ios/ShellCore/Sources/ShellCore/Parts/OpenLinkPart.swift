// 點分享連結打開 App（萬用連結，情境 bridge-scenarios/current/openLink.json）。
// 網站的 apple-app-site-association 只認首頁的 #share=…（server/apple-app-site-association.json）；系統把網址交給 App（SceneDelegate 叫 handOver）。
// 殼只拆出連結的那串字，網頁照分享連結的規則打開（src/lib/flow-file.svelte.ts 的 openLink）。跟 OpenFilePart 一樣：
// 殼收著、說 linkOpened；網頁拿（takeOpenedLink），拿過就沒了，重新載入不會又打開。App 剛打開時網頁一開始就先拿，拿到就不開上次那支。
import Foundation

@MainActor
public final class OpenLinkPart: BridgePart {
    private let site: URL
    private let outbox: ShellOutbox
    /// 交給 App、網頁還沒拿的那條連結的那串字。
    private var held: String?

    /// site：自己的網站（別的網站的網址不算分享連結）。
    public init(site: URL, outbox: ShellOutbox = ShellOutbox()) {
        self.site = site
        self.outbox = outbox
    }

    /// 系統把點的網址交給 App：是自己網站首頁的分享連結就收著（網頁還沒拿又來一條，換成新的），跟網頁說一聲；不是回 false。
    @discardableResult
    public func handOver(_ url: URL) -> Bool {
        guard let token = shareToken(in: url) else { return false }
        held = token
        outbox.emit("linkOpened", nil)
        return true
    }

    public var feature: String? { "openLink" }
    public var messages: Set<String> { ["takeOpenedLink"] }

    public func handle(name: String, body: JSONValue) async throws -> JSONValue {
        defer { held = nil }
        return held.map { .string($0) } ?? nil
    }

    /// 網址是自己網站首頁的「#share=連結」就回連結的那串字（解開編碼），不是回 nil（src/lib/share-link.ts 的 shareTokenIn）。
    private func shareToken(in url: URL) -> String? {
        let prefix = "share="
        guard url.scheme == site.scheme, url.host == site.host, url.port == site.port,
              ["", "/"].contains(url.path), let fragment = url.fragment(percentEncoded: true),
              fragment.hasPrefix(prefix), fragment.count > prefix.count else { return nil }
        return String(fragment.dropFirst(prefix.count)).removingPercentEncoding
    }
}
