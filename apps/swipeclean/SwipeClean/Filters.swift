import Photos
import SwiftUI

enum MediaKind: String, CaseIterable, Identifiable, Codable {
    case all, photos, screenshots, screenRecordings, videos, livePhotos, selfies, panoramas, bursts, favorites, large
    var id: String { rawValue }

    var title: String {
        switch self {
        case .all: return String(localized: "Todo")
        case .photos: return String(localized: "Fotos")
        case .screenshots: return String(localized: "Capturas")
        case .screenRecordings: return String(localized: "Grabaciones de pantalla")
        case .videos: return String(localized: "Vídeos")
        case .livePhotos: return String(localized: "Live Photos")
        case .selfies: return String(localized: "Selfies")
        case .panoramas: return String(localized: "Panorámicas")
        case .bursts: return String(localized: "Ráfagas")
        case .favorites: return String(localized: "Favoritas")
        case .large: return String(localized: "Archivos grandes")
        }
    }

    var icon: String {
        switch self {
        case .all: return "square.grid.2x2"
        case .photos: return "photo"
        case .screenshots: return "camera.viewfinder"
        case .screenRecordings: return "record.circle"
        case .videos: return "video"
        case .livePhotos: return "livephoto"
        case .selfies: return "person.crop.square"
        case .panoramas: return "pano"
        case .bursts: return "square.stack.3d.down.right"
        case .favorites: return "heart"
        case .large: return "externaldrive"
        }
    }

    var predicate: NSPredicate {
        let img = PHAssetMediaType.image.rawValue, vid = PHAssetMediaType.video.rawValue
        switch self {
        case .all, .selfies: return NSPredicate(format: "mediaType == %d || mediaType == %d", img, vid)
        // PhotoKit mishandles "(mediaSubtypes & x) == 0" (matched 1 of 36 photos in CI); NOT of the "!= 0" form works
        case .photos: return NSCompoundPredicate(andPredicateWithSubpredicates: [
            NSPredicate(format: "mediaType == %d", img),
            NSCompoundPredicate(notPredicateWithSubpredicate: NSPredicate(format: "(mediaSubtypes & %d) != 0", PHAssetMediaSubtype.photoScreenshot.rawValue)),
        ])
        case .screenshots: return NSPredicate(format: "(mediaSubtypes & %d) != 0", PHAssetMediaSubtype.photoScreenshot.rawValue)
        case .screenRecordings: return NSPredicate(format: "mediaType == %d && (mediaSubtypes & %d) != 0", vid, PHAssetMediaSubtype.videoScreenRecording.rawValue)
        case .videos: return NSPredicate(format: "mediaType == %d", vid)
        case .livePhotos: return NSPredicate(format: "(mediaSubtypes & %d) != 0", PHAssetMediaSubtype.photoLive.rawValue)
        case .panoramas: return NSPredicate(format: "(mediaSubtypes & %d) != 0", PHAssetMediaSubtype.photoPanorama.rawValue)
        case .bursts: return NSPredicate(format: "burstIdentifier != nil")
        case .favorites: return NSPredicate(format: "favorite == YES")
        // shortcut: PhotoKit has no file-size fetch key, so "large" = videos over 1 min, longest first; upgrade to the size cache if users ask
        case .large: return NSPredicate(format: "mediaType == %d && duration > 60", vid)
        }
    }
}

enum DatePreset: String, CaseIterable, Identifiable, Codable {
    case any, thisMonth, lastMonth, thisYear, lastYear, custom, month
    var id: String { rawValue }
    var title: String {
        switch self {
        case .any: return String(localized: "Cualquier fecha")
        case .thisMonth: return String(localized: "Este mes")
        case .lastMonth: return String(localized: "El mes pasado")
        case .thisYear: return String(localized: "Este año")
        case .lastYear: return String(localized: "El año pasado")
        case .custom: return String(localized: "Personalizado")
        case .month: return String(localized: "Mes")
        }
    }
}

/// Tipo + fecha + álbum, combinables. Se guarda en UserDefaults como JSON.
struct FilterState: Codable, Equatable {
    var kind = MediaKind.all
    var date = DatePreset.any
    var from = Calendar.current.date(byAdding: .month, value: -1, to: Date()) ?? Date()
    var to = Date()
    var month: Date?
    var albumID: String?
    var albumTitle: String?

    var isDefault: Bool { kind == .all && date == .any && albumID == nil }

    var range: (Date, Date)? {
        let cal = Calendar.current, now = Date(), far = Date.distantFuture
        let m0 = cal.dateInterval(of: .month, for: now)?.start ?? now
        let y0 = cal.dateInterval(of: .year, for: now)?.start ?? now
        func add(_ c: Calendar.Component, _ n: Int, _ d: Date) -> Date { cal.date(byAdding: c, value: n, to: d) ?? d }
        switch date {
        case .any: return nil
        case .thisMonth: return (m0, far)
        case .lastMonth: return (add(.month, -1, m0), m0)
        case .thisYear: return (y0, far)
        case .lastYear: return (add(.year, -1, y0), y0)
        case .custom: return (cal.startOfDay(for: min(from, to)), add(.day, 1, cal.startOfDay(for: max(from, to))))
        case .month:
            guard let m = month else { return nil }
            return (m, add(.month, 1, m))
        }
    }

    var dateLabel: String {
        switch date {
        case .custom: return "\(from.formatted(date: .abbreviated, time: .omitted)) – \(to.formatted(date: .abbreviated, time: .omitted))"
        case .month: return month.map { $0.formatted(.dateTime.month(.wide).year()) } ?? date.title
        default: return date.title
        }
    }

    /// Seguro fuera del hilo principal (PHFetchResult es perezoso y thread-safe).
    func fetch(newestFirst: Bool) -> PHFetchResult<PHAsset> {
        let o = PHFetchOptions()
        o.sortDescriptors = kind == .large
            ? [NSSortDescriptor(key: "duration", ascending: false)]
            : [NSSortDescriptor(key: "creationDate", ascending: !newestFirst)]
        var ps = [kind.predicate]
        if let r = range { ps.append(NSPredicate(format: "creationDate >= %@ && creationDate < %@", r.0 as NSDate, r.1 as NSDate)) }
        o.predicate = NSCompoundPredicate(andPredicateWithSubpredicates: ps)
        // shortcut: Selfies is a smart album, so it replaces a chosen album instead of intersecting with it
        let col: PHAssetCollection?
        if kind == .selfies {
            col = PHAssetCollection.fetchAssetCollections(with: .smartAlbum, subtype: .smartAlbumSelfPortraits, options: nil).firstObject
        } else if let id = albumID {
            col = PHAssetCollection.fetchAssetCollections(withLocalIdentifiers: [id], options: nil).firstObject
        } else {
            col = nil
        }
        // Dentro de una colección PhotoKit no aplica bien los predicados de mediaSubtypes, así que se intersecta
        // por identificador sobre la biblioteca entera. «Recientes» ya es la biblioteca entera.
        if let col, col.assetCollectionSubtype != .smartAlbumUserLibrary {
            var ids: [String] = []
            PHAsset.fetchAssets(in: col, options: nil).enumerateObjects { a, _, _ in ids.append(a.localIdentifier) }
            ps.append(NSPredicate(format: "localIdentifier IN %@", ids))
            o.predicate = NSCompoundPredicate(andPredicateWithSubpredicates: ps)
        }
        return PHAsset.fetchAssets(with: o)
    }
}

struct AlbumItem: Identifiable {
    let id: String
    let title: String
    let count: Int
    let recents: Bool
}

struct MonthItem: Identifiable {
    var id: Date { start }
    let start: Date
    var total = 0
    var left = 0
}

/// Listados para el menú de filtros. Lentos con bibliotecas grandes: llamar fuera del hilo principal.
enum Library {
    static func albums() -> [AlbumItem] {
        var out: [AlbumItem] = []
        let smart: [PHAssetCollectionSubtype] = [.smartAlbumUserLibrary, .smartAlbumFavorites, .smartAlbumRecentlyAdded,
                                                 .smartAlbumScreenshots, .smartAlbumVideos, .smartAlbumSelfPortraits,
                                                 .smartAlbumLivePhotos, .smartAlbumPanoramas, .smartAlbumBursts]
        for s in smart {
            guard let c = PHAssetCollection.fetchAssetCollections(with: .smartAlbum, subtype: s, options: nil).firstObject else { continue }
            let n = PHAsset.fetchAssets(in: c, options: nil).count
            if n > 0 || s == .smartAlbumUserLibrary {
                out.append(AlbumItem(id: c.localIdentifier, title: c.localizedTitle ?? "", count: n, recents: s == .smartAlbumUserLibrary))
            }
        }
        PHAssetCollection.fetchAssetCollections(with: .album, subtype: .any, options: nil).enumerateObjects { c, _, _ in
            out.append(AlbumItem(id: c.localIdentifier, title: c.localizedTitle ?? "", count: PHAsset.fetchAssets(in: c, options: nil).count, recents: false))
        }
        return out
    }

    static func months(_ decided: Set<String>) -> [MonthItem] {
        let cal = Calendar.current
        var map: [Date: MonthItem] = [:]
        let o = PHFetchOptions()
        o.predicate = MediaKind.all.predicate
        PHAsset.fetchAssets(with: o).enumerateObjects { a, _, _ in
            guard let d = a.creationDate, let m = cal.dateInterval(of: .month, for: d)?.start else { return }
            var item = map[m] ?? MonthItem(start: m)
            item.total += 1
            if !decided.contains(a.localIdentifier) { item.left += 1 }
            map[m] = item
        }
        return map.values.sorted { $0.start > $1.start }
    }
}
