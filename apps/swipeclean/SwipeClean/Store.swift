import Photos
import SwiftUI

enum LibraryFilter: String, CaseIterable, Identifiable {
    case all, screenshots, videos
    var id: String { rawValue }
    var title: String { ["all": "Todo", "screenshots": "Capturas", "videos": "Vídeos"][rawValue]! }
}

/// Estado de la revisión. Todo vive en el iPhone (UserDefaults); no hay código de red.
@MainActor
final class Store: ObservableObject {
    @Published var auth = PHPhotoLibrary.authorizationStatus(for: .readWrite)
    @Published private(set) var current: PHAsset?
    @Published private(set) var remaining = 0
    @Published private(set) var trash: [String]          // localIdentifiers en cola para borrar
    @Published private(set) var keptCount: Int
    @Published var filter: LibraryFilter { didSet { save(); reload() } }
    @Published var newestFirst: Bool { didSet { save(); reload() } }

    let images = PHCachingImageManager()
    private var kept: Set<String>
    private var trashSet: Set<String>
    private var fetch = PHFetchResult<PHAsset>()
    private var index = 0
    private var history: [(id: String, index: Int, deleted: Bool)] = []
    private let d = UserDefaults.standard

    init() {
        let d = UserDefaults.standard
        let k = Set(d.stringArray(forKey: "kept") ?? []), t = d.stringArray(forKey: "trash") ?? []
        kept = k
        trash = t
        trashSet = Set(t)
        keptCount = k.count
        filter = LibraryFilter(rawValue: d.string(forKey: "filter") ?? "") ?? .all
        newestFirst = d.object(forKey: "newestFirst") as? Bool ?? true
        images.allowsCachingHighQualityImages = false
        if auth == .authorized || auth == .limited { reload() }
    }

    var canUndo: Bool { !history.isEmpty }

    func requestAccess() async {
        auth = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
        if auth == .authorized || auth == .limited { reload() }
    }

    func reload() {
        let o = PHFetchOptions()
        o.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: !newestFirst)]
        switch filter {
        case .all: o.predicate = NSPredicate(format: "mediaType == %d || mediaType == %d", PHAssetMediaType.image.rawValue, PHAssetMediaType.video.rawValue)
        case .videos: o.predicate = NSPredicate(format: "mediaType == %d", PHAssetMediaType.video.rawValue)
        case .screenshots: o.predicate = NSPredicate(format: "(mediaSubtypes & %d) != 0", PHAssetMediaSubtype.photoScreenshot.rawValue)
        }
        fetch = PHAsset.fetchAssets(with: o)
        var alive = Set<String>(), left = 0
        fetch.enumerateObjects { a, _, _ in
            if self.trashSet.contains(a.localIdentifier) { alive.insert(a.localIdentifier) }
            if !self.isDecided(a.localIdentifier) { left += 1 }
        }
        if filter == .all { prune(alive) } // borrados fuera de la app: fuera de la cola
        remaining = left
        index = 0
        history = []
        advance()
    }

    func decide(delete: Bool) {
        guard let a = current else { return }
        let id = a.localIdentifier
        history.append((id, index, delete))
        if delete { trash.append(id); trashSet.insert(id) } else { kept.insert(id); keptCount = kept.count }
        remaining -= 1
        index += 1
        save()
        advance()
    }

    func undo() {
        guard let last = history.popLast() else { return }
        if last.deleted { trash.removeAll { $0 == last.id }; trashSet.remove(last.id) } else { kept.remove(last.id); keptCount = kept.count }
        remaining += 1
        index = last.index
        save()
        advance()
    }

    func unqueue(_ id: String) {
        trash.removeAll { $0 == id }
        trashSet.remove(id)
        save()
        reload()
    }

    /// Un único lote: iOS pide una confirmación y lo manda a "Eliminado recientemente" (30 días).
    func deleteQueued() async -> Bool {
        let ids = trash
        let assets = PHAsset.fetchAssets(withLocalIdentifiers: ids, options: nil)
        do {
            try await PHPhotoLibrary.shared().performChanges { PHAssetChangeRequest.deleteAssets(assets) }
        } catch { return false } // cancelado o error: la cola se conserva
        trashSet.subtract(ids)
        trash.removeAll { !trashSet.contains($0) }
        save()
        reload()
        return true
    }

    func resetProgress() {
        kept = []; keptCount = 0
        save()
        reload()
    }

    func upcoming(_ n: Int) -> [PHAsset] {
        var out: [PHAsset] = [], i = index + 1
        while out.count < n && i < fetch.count {
            let a = fetch.object(at: i)
            if !isDecided(a.localIdentifier) { out.append(a) }
            i += 1
        }
        return out
    }

    private func isDecided(_ id: String) -> Bool { kept.contains(id) || trashSet.contains(id) }

    private func advance() {
        while index < fetch.count && isDecided(fetch.object(at: index).localIdentifier) { index += 1 }
        current = index < fetch.count ? fetch.object(at: index) : nil
    }

    private func prune(_ alive: Set<String>) {
        guard alive.count != trashSet.count else { return }
        trashSet = alive
        trash.removeAll { !alive.contains($0) }
        save()
    }

    private func save() {
        d.set(Array(kept), forKey: "kept")
        d.set(trash, forKey: "trash")
        d.set(filter.rawValue, forKey: "filter")
        d.set(newestFirst, forKey: "newestFirst")
    }
}
