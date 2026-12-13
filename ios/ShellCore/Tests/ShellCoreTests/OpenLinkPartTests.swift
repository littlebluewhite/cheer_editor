// 點分享連結打開 App（萬用連結）。網頁和殼說的話在 bridge-scenarios/current/openLink.json（ScenarioTests 跑）；
// 這裡測情境測不到的：哪些網址算分享連結（設密碼的信、首頁、別的網站不算）、交了兩次只給最後那個。點連結跳 App 要真機試。
import Foundation
import Testing
import ShellCore

@MainActor
struct OpenLinkPartTests {
    private let site = SiteAddress.production

    @Test func 交給App就跟網頁說一聲_網頁拿到連結的那串字_拿過就沒了() async throws {
        var said: [String] = []
        let outbox = ShellOutbox()
        outbox.deliver = { name, _ in said.append(name) }
        let part = OpenLinkPart(site: site, outbox: outbox)
        #expect(try await part.handle(name: "takeOpenedLink", body: nil) == nil)
        #expect(part.handOver(URL(string: "https://littlebluewhite.com/#share=abc123")!))
        #expect(said == ["linkOpened"])
        #expect(try await part.handle(name: "takeOpenedLink", body: nil) == "abc123")
        #expect(try await part.handle(name: "takeOpenedLink", body: nil) == nil)
    }

    @Test func 網頁還沒拿又交一個_給最後那個() async throws {
        let part = OpenLinkPart(site: site)
        part.handOver(URL(string: "https://littlebluewhite.com/#share=first")!)
        part.handOver(URL(string: "https://littlebluewhite.com/#share=second")!)
        #expect(try await part.handle(name: "takeOpenedLink", body: nil) == "second")
    }

    @Test func 連結裡編過碼的字_解開再給() async throws {
        let part = OpenLinkPart(site: site)
        part.handOver(URL(string: "https://littlebluewhite.com/#share=a%2Bb")!)
        #expect(try await part.handle(name: "takeOpenedLink", body: nil) == "a+b")
    }

    @Test(arguments: [
        "https://littlebluewhite.com/",
        "https://littlebluewhite.com/#share=",
        "https://littlebluewhite.com/set-password#token=abc",
        "https://littlebluewhite.com/guide#share=abc",
        "https://example.com/#share=abc",
        "http://littlebluewhite.com/#share=abc",
    ])
    func 不是分享連結_不收也不說(address: String) async throws {
        var said: [String] = []
        let outbox = ShellOutbox()
        outbox.deliver = { name, _ in said.append(name) }
        let part = OpenLinkPart(site: site, outbox: outbox)
        #expect(!part.handOver(URL(string: address)!))
        #expect(said.isEmpty)
        #expect(try await part.handle(name: "takeOpenedLink", body: nil) == nil)
    }
}
