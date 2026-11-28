import SwiftUI

@main
struct HomeDTApp: App {
    @State private var session = Session()

    var body: some Scene {
        WindowGroup {
            Group {
                if session.isSignedIn {
                    RootView()
                } else {
                    LoginView()
                }
            }
            .environment(session)
            .preferredColorScheme(.dark)
            .tint(.purple)
        }
    }
}
