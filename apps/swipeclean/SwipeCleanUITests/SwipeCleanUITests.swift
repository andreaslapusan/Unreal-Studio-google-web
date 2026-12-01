import XCTest

/// Recorre la app con ~30 fotos de prueba (10 grupos de 3 casi iguales) + 4 páginas de texto distintas + 6 capturas de chats distintos, añadidas por el CI.
/// Nunca confirma el diálogo de borrado de iOS: solo comprueba que la cola se llena.
final class SwipeCleanUITests: XCTestCase {
    private let app = XCUIApplication()

    override func setUpWithError() throws { continueAfterFailure = false }

    private func el(_ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }
    private func count(_ id: String) -> Int { Int(el(id).value as? String ?? "") ?? -1 }

    private func waitCount(_ id: String, _ msg: String, timeout: TimeInterval = 10, _ ok: (Int) -> Bool) {
        let end = Date().addingTimeInterval(timeout)
        while !ok(count(id)) && Date() < end { RunLoop.current.run(until: Date().addingTimeInterval(0.25)) }
        XCTAssertTrue(ok(count(id)), "\(msg): \(id)=\(count(id))")
    }

    private func photos(_ g: Int) -> Int {
        app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "similar.photo.\(g).")).count
    }

    private func waitLabel(_ text: String, timeout: TimeInterval = 30) {
        XCTAssertTrue(app.staticTexts[text].waitForExistence(timeout: timeout), "expected \(text): \(el("similar.count").value as? String ?? "-")")
    }

    private func tap(_ id: String, timeout: TimeInterval = 10) {
        let e = el(id)
        XCTAssertTrue(e.waitForExistence(timeout: timeout), "missing \(id)")
        e.tap()
    }

    private func shot(_ name: String) {
        Thread.sleep(forTimeInterval: 1)
        let a = XCTAttachment(screenshot: app.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }

    private func allowPhotosIfAsked() {
        let allow = app.buttons["perm.allow"]
        guard allow.waitForExistence(timeout: 4) else { return }
        shot("00-permiso")
        allow.tap()
        // iOS 18+: hoja de acceso total; puede venir de SpringBoard o del propio proceso
        let hosts = [XCUIApplication(bundleIdentifier: "com.apple.springboard"), app]
        let labels = ["Allow Full Access", "Permitir acceso total", "Allow Access to All Photos", "Permitir acceso a todas las fotos", "Allow", "Permitir"]
        let end = Date().addingTimeInterval(20)
        while Date() < end {
            for h in hosts {
                for l in labels where h.buttons[l].exists {
                    h.buttons[l].tap()
                    return
                }
            }
            RunLoop.current.run(until: Date().addingTimeInterval(0.5))
        }
        XCTFail("photo permission sheet not found")
    }

    func testMainFlow() {
        app.launchArguments = ["-uitestReset", "-AppleLanguages", "(es)", "-AppleLocale", "es_ES"]
        app.launch()

        // Permiso
        allowPhotosIfAsked()
        XCTAssertTrue(el("card").waitForExistence(timeout: 40), "no photo card (permission or empty library)")
        waitCount("count.remaining", "sample photos not visible", timeout: 20) { $0 >= 20 }
        shot("01-principal")

        // Deslizar izquierda / derecha
        el("card").swipeLeft(velocity: .fast)
        waitCount("count.trash", "swipe left should queue") { $0 == 1 }
        el("card").swipeRight(velocity: .fast)
        waitCount("count.kept", "swipe right should keep") { $0 == 1 }
        shot("02-deslizado")

        // Deshacer
        tap("btn.undo")
        waitCount("count.kept", "undo keep") { $0 == 0 }

        // Deshacer sobrevive a un cambio de filtro
        tap("filters.open")
        tap("kind.photos")
        shot("03-filtros")
        tap("filters.apply")
        XCTAssertTrue(el("chip.kind").waitForExistence(timeout: 5), "kind chip")
        tap("btn.undo")
        waitCount("count.trash", "undo after a filter change") { $0 == 0 }

        // Recuento por tipo (diagnóstico, no bloquea): cuántas fotos deja cada filtro
        var matrix: [String] = []
        for k in ["photos", "screenshots", "videos", "livePhotos", "favorites", "bursts", "all"] {
            tap("filters.open")
            tap("kind.\(k)")
            tap("filters.apply")
            RunLoop.current.run(until: Date().addingTimeInterval(2))
            matrix.append("\(k)=\(count("count.remaining"))")
        }
        let m = XCTAttachment(string: matrix.joined(separator: " "))
        m.name = "kind-matrix"
        m.lifetime = .keepAlways
        add(m)
        print("KIND MATRIX:", matrix.joined(separator: " "))
        XCTAssertTrue(matrix.first.map { (Int($0.dropFirst(7)) ?? 0) >= 30 } ?? false, "Fotos filter should keep the 30 sample photos: \(matrix)")

        // Cambio de álbum
        tap("filters.open")
        tap("album.open")
        tap("album.recents", timeout: 20)
        tap("filters.apply")
        XCTAssertTrue(el("chip.album").waitForExistence(timeout: 5), "album chip")
        XCTAssertFalse(el("chip.kind").exists, "kind reset to all")
        XCTAssertTrue(el("card").waitForExistence(timeout: 20), "card after album switch")
        waitCount("count.remaining", "photos + album filter lost photos", timeout: 20) { $0 >= 20 }
        shot("04-album")

        // Pantalla completa
        el("card").tap()
        XCTAssertTrue(el("fullscreen.close").waitForExistence(timeout: 5), "full screen")
        shot("05-pantalla-completa")
        tap("fullscreen.close")

        // Filtros > Fecha: Desde/Hasta siempre visibles
        tap("filters.open")
        XCTAssertTrue(el("filters.from").waitForExistence(timeout: 5), "date from row")
        XCTAssertTrue(el("filters.to").exists, "date to row")
        tap("filters.reset")
        tap("filters.apply")

        // Fotos similares: pestaña (no hoja), con la barra de pestañas visible
        tap("similar.open")
        XCTAssertTrue(app.tabBars.firstMatch.waitForExistence(timeout: 5), "tab bar visible in Similares")
        XCTAssertFalse(el("similar.close").exists, "Similares is not a sheet")
        // Filtro de fecha en Similares: «Este mes» excluye las fotos de prueba (2025) → 0 grupos
        tap("similar.filters.open")
        XCTAssertTrue(el("filters.from").waitForExistence(timeout: 5), "date from row in Similares")
        let period = el("filters.period").waitForExistence(timeout: 3) ? el("filters.period") : app.buttons["Periodo"].firstMatch
        period.tap()
        let month = app.buttons["Este mes"].firstMatch
        XCTAssertTrue(month.waitForExistence(timeout: 5), "period menu")
        month.tap()
        tap("filters.apply")
        XCTAssertTrue(el("similar.chip.date").waitForExistence(timeout: 5), "date chip in Similares")
        tap("similar.scan")
        XCTAssertTrue(el("similar.empty").waitForExistence(timeout: 240), "date filter should leave no groups")
        shot("06a-similares-filtro-fecha")
        tap("similar.chip.date") // quitar el filtro recalcula los grupos
        let found = el("similar.group.0").waitForExistence(timeout: 240) && app.tabBars.firstMatch.exists
        shot("06-similares")
        XCTAssertTrue(found, "no similar groups found: \(el("similar.empty").value as? String ?? "-")")
        if !app.staticTexts["10 grupos"].exists { // diagnóstico: ver qué grupo sobra
            for _ in 0..<20 where !el("similar.group.10").exists { app.swipeUp() }
            shot("06b-grupo-extra")
            for _ in 0..<20 where !el("similar.queue.0").isHittable { app.swipeDown() }
        }
        let dbg = XCTAttachment(string: el("similar.count").value as? String ?? "-")
        dbg.name = "similar-debug"
        dbg.lifetime = .keepAlways
        add(dbg)
        XCTAssertTrue(app.staticTexts["10 grupos"].exists, "expected exactly 10 similar groups: \(el("similar.count").value as? String ?? "-")")
        // Tocar una foto del grupo: pantalla completa y «Volver»
        tap("similar.photo.0.0")
        XCTAssertTrue(el("fullscreen.close").waitForExistence(timeout: 5), "group photo full screen")
        shot("06c-similar-pantalla-completa")
        tap("fullscreen.close")
        XCTAssertTrue(el("similar.group.0").waitForExistence(timeout: 5), "back to groups")
        XCTAssertEqual(photos(0), 3, "group 0 starts with 3 photos")

        // Deslizar dentro del grupo: saltar (botón y gesto abajo) no decide; izquierda pone en cola
        tap("similar.swipe.0")
        XCTAssertTrue(el("chip.group").waitForExistence(timeout: 5), "group chip")
        waitCount("count.remaining", "group swipe shows the 3 photos") { $0 == 3 }
        let trash0 = count("count.trash"), kept0 = count("count.kept")
        tap("btn.skip")
        waitCount("count.remaining", "skip button") { $0 == 2 }
        XCTAssertEqual(count("count.trash"), trash0, "skip must not queue")
        XCTAssertEqual(count("count.kept"), kept0, "skip must not keep")
        el("card").swipeLeft(velocity: .fast)
        waitCount("count.trash", "swipe left in group") { $0 == trash0 + 1 }
        el("card").swipeDown(velocity: .fast)
        waitCount("count.remaining", "skip gesture") { $0 == 0 }
        shot("06d-grupo-saltado")
        tap("chip.group")

        // La foto en cola desaparece del grupo (sin hueco); el grupo sigue con 2
        tap("similar.open")
        XCTAssertTrue(el("similar.group.0").waitForExistence(timeout: 10), "groups kept after swipe")
        let end = Date().addingTimeInterval(10)
        while photos(0) != 2 && Date() < end { RunLoop.current.run(until: Date().addingTimeInterval(0.25)) }
        XCTAssertEqual(photos(0), 2, "queued photo should leave the group")
        XCTAssertTrue(app.staticTexts["10 grupos"].exists, "group with 2 photos stays")
        shot("06e-grupo-sin-la-foto")

        tap("similar.queue.0")
        waitLabel("9 grupos")

        // Todas ✓ → «Guardar todas»: se conservan, el grupo desaparece y no vuelve al buscar otra vez
        tap("similar.mark.0.1")
        tap("similar.mark.0.2")
        let keepAll = el("similar.queue.0")
        XCTAssertEqual(keepAll.label, "Guardar todas", "all marked keep → Guardar todas")
        XCTAssertTrue(keepAll.isEnabled, "Guardar todas enabled")
        shot("06f-guardar-todas")
        keepAll.tap()
        waitLabel("8 grupos")
        tap("similar.scan")
        RunLoop.current.run(until: Date().addingTimeInterval(1))
        XCTAssertTrue(el("similar.group.0").waitForExistence(timeout: 240), "groups after rescan")
        waitLabel("8 grupos")
        shot("06g-tras-guardar-todas")

        app.tabBars.buttons["Deslizar"].tap()
        waitCount("count.kept", "Guardar todas keeps the 3 photos") { $0 >= 4 } // 1 mejor de queue.0 + 3
        waitCount("count.trash", "group should be queued") { $0 >= 1 }
        shot("07-cola")

        // La revisión lista lo que está en cola (sin confirmar el borrado de iOS)
        tap("review.open")
        XCTAssertTrue(el("review.item").waitForExistence(timeout: 10), "review lists queued items")
        shot("08-revisar")
        tap("review.close")
    }
}
