/**
 * Custom i18next language detector that maps user country (via free IP geo
 * lookup) to one of our supported languages.
 *
 * Rules:
 *  - Spain + LATAM (Spanish-speaking) → "es"
 *  - Romania → "ro"
 *  - Everything else → "en"
 *
 * Runs only when the user has not stored an explicit choice in localStorage,
 * so the manual switcher always wins. Inside the native app (Capacitor) the
 * device language goes before the IP lookup; browsers are unchanged.
 */
import type { LanguageDetectorAsyncModule } from "i18next";
// Con extensión: scripts/check-native-app.ts importa este módulo con node (sin bundler).
import { isNativeApp } from "./nativeApp.ts";

const LATAM_ES = new Set([
  "ES", // Spain
  "AR", "BO", "CL", "CO", "CR", "CU", "DO", "EC", "SV", "GT",
  "HN", "MX", "NI", "PA", "PY", "PE", "PR", "UY", "VE", "GQ",
]);

const STORAGE_KEY = "_unreal_lang";
const GEO_CACHE_KEY = "_unreal_geo_country";

type Supported = "es" | "en" | "ro";

function countryToLang(country: string | null | undefined): Supported {
  if (!country) return "en";
  const c = country.toUpperCase();
  if (c === "RO") return "ro";
  if (LATAM_ES.has(c)) return "es";
  return "en";
}

// Idioma del dispositivo: el primero de navigator.languages que tengamos ("in" = código antiguo del indonesio en Android).
function deviceLang(): string | null {
  for (const tag of navigator.languages?.length ? navigator.languages : [navigator.language]) {
    const l = String(tag || "").toLowerCase().split(/[-_]/)[0];
    const m = l === "in" ? "id" : l;
    if (["es", "en", "ro", "id"].includes(m)) return m;
  }
  return null;
}

async function fetchCountry(): Promise<string | null> {
  // Try cache first
  try {
    const cached = localStorage.getItem(GEO_CACHE_KEY);
    if (cached) return cached;
  } catch {
    /* ignore storage errors */
  }

  try {
    const res = await fetch("https://ipapi.co/json/", {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { country_code?: string };
    const code = data.country_code ?? null;
    if (code) {
      try {
        localStorage.setItem(GEO_CACHE_KEY, code);
      } catch {
        /* ignore */
      }
    }
    return code;
  } catch {
    return null;
  }
}

export const geoLanguageDetector: LanguageDetectorAsyncModule = {
  type: "languageDetector",
  async: true,
  init: () => {
    /* no-op */
  },
  detect: async (callback: (lng: string | readonly string[]) => void) => {
    // 0. ?lang= en la URL gana sobre todo (los emails al cliente enlazan con su
    //    idioma preferido, p.ej. /cliente?lang=es). Se persiste para que mantenga
    //    el idioma al navegar dentro del portal.
    try {
      const urlLang = new URLSearchParams(window.location.search).get('lang');
      const allowed = ['es', 'en', 'ro', 'id'];
      if (urlLang && allowed.includes(urlLang)) {
        try { localStorage.setItem(STORAGE_KEY, urlLang); } catch { /* ignore */ }
        callback(urlLang);
        return urlLang;
      }
    } catch {
      /* ignore */
    }

    // 0b. Prefijo de idioma en la ruta (/es/…, /en/…): manda. Si no, el lookup
    //     por IP (asíncrono) llegaba después de LangSetter y pisaba el idioma de
    //     la URL (p.ej. /es/proyecto/… salía en inglés fuera de España).
    const pathLang = window.location.pathname.split('/')[1];
    if (['es', 'en', 'ro', 'id'].includes(pathLang)) {
      callback(pathLang);
      return pathLang;
    }

    // 0c. /report/… (enlaces de reportes en emails): idioma del navegador, si no inglés.
    if (window.location.pathname.startsWith('/report/')) {
      const dev = deviceLang() || 'en';
      callback(dev);
      return dev;
    }

    // 1. localStorage override
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        callback(stored);
        return stored;
      }
    } catch {
      /* ignore */
    }

    // 1b. Solo dentro de la app nativa: idioma del móvil antes que la IP (en el navegador, igual que antes).
    if (isNativeApp()) {
      const dev = deviceLang();
      if (dev) {
        callback(dev);
        return dev;
      }
    }

    // 2. IP-based country lookup
    const country = await fetchCountry();
    const lng = countryToLang(country);
    callback(lng);
    return lng;
  },
  cacheUserLanguage: (lng: string) => {
    // fr/de/it/nl only translate the agency signup: never persist them as the site-wide language.
    if (["fr", "de", "it", "nl"].includes(lng)) return;
    try {
      localStorage.setItem(STORAGE_KEY, lng);
    } catch {
      /* ignore */
    }
  },
};
