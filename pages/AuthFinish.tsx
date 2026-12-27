/**
 * /auth/finish — completes the auth handshake for both flows:
 *   1. Magic-link (Supabase appends ?code= to the redirect URL)
 *   2. Google OAuth (Supabase appends #access_token=...&refresh_token=... after
 *      the path, so the URL ends up like `/auth/finish#access_token=...`).
 *
 * Supabase's auto-detect-session normally handles the hash fragment, but we
 * parse it explicitly to be defensive and to strip the fragment after use so
 * a refresh doesn't re-process a consumed token.
 */
import { useTranslation } from 'react-i18next';
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth-context";
import { supabase } from "../lib/supabase";
import { portalPath } from "../lib/portalUrls";

function extractOAuthTokens(href: string): { access_token: string; refresh_token: string } | null {
  const hashIdx = href.indexOf("#");
  if (hashIdx < 0) return null;
  const fragment = href.slice(hashIdx + 1);
  const params = new URLSearchParams(fragment);
  const access_token = params.get("access_token");
  const refresh_token = params.get("refresh_token");
  if (!access_token || !refresh_token) return null;
  return { access_token, refresh_token };
}

export default function AuthFinish() {
  const { t } = useTranslation();
  const { user, role, loading } = useAuth();
  const navigate = useNavigate();
  const [errored, setErrored] = useState(false);
  // Portal desde el que se pidió el enlace (?portal=) — para enrutar al portal
  // correcto y no cruzar (p.ej. magic link de cliente abriendo empleados).
  const [preferredPortal] = useState(() => { try { return new URLSearchParams(window.location.search).get("portal"); } catch { return null; } });

  // Auth handshake — covers both flows:
  //   1) Implicit/OAuth: Supabase appends #access_token=... in the fragment
  //   2) PKCE (default for v2 magic links + Google with PKCE): ?code=xxx in the
  //      query string. exchangeCodeForSession swaps that for an actual session.
  useEffect(() => {
    const url = window.location.href;

    // Path 1: fragment tokens (OAuth implicit flow)
    const tokens = extractOAuthTokens(url);
    if (tokens) {
      void supabase.auth
        .setSession(tokens)
        .then(({ error }) => {
          if (error) {
            console.error("[auth-finish] setSession failed:", error);
            setErrored(true);
          } else {
            const cleaned = url.replace(/#access_token=[^]*$/, "");
            window.history.replaceState({}, "", cleaned);
          }
        })
        .catch(() => setErrored(true));
      return;
    }

    // Path 2: PKCE code exchange
    const search = new URLSearchParams(window.location.search);
    const code = search.get("code");
    if (code) {
      void supabase.auth
        .exchangeCodeForSession(code)
        .then(({ error }) => {
          if (error) {
            console.error("[auth-finish] exchangeCodeForSession failed:", error);
            setErrored(true);
          } else {
            // Drop the ?code so a refresh doesn't replay it.
            const cleaned = window.location.pathname;
            window.history.replaceState({}, "", cleaned);
          }
        })
        .catch(() => setErrored(true));
      return;
    }
    // No tokens, no code → AuthProvider's auto-detect-session may already
    // have a valid session in storage from a previous handshake. We just
    // wait for `user` to populate via onAuthStateChange.
  }, []);

  useEffect(() => {
    if (loading) return;
    if (!user) {
      // Give Supabase 4s (longer for OAuth round-trip) before bailing.
      const timer = setTimeout(() => setErrored(true), 4000);
      return () => clearTimeout(timer);
    }
    // user logged in → route by role. Employees (team_members table) take
    // precedence: a team member who is also a profile.admin still wants
    // their /manager/dashboard so they can manage their own time off.
    setTimeout(async () => {
      // Enrutado UNIFICADO multi-rol: get_my_portals() devuelve los portales del usuario.
      const DASH: Record<string, string> = {
        cliente: "/cliente/dashboard",
        agencias: "/agencias/dashboard",
        empleados: "/empleados/dashboard",
        admin: "/admin",
      };
      try {
        const { data } = await supabase.rpc("get_my_portals");
        const list = ((data as string[]) || []).filter(Boolean);
        if (list.length > 0) {
          // Prioriza el portal del enlace si el usuario pertenece a él.
          const target = (preferredPortal && list.includes(preferredPortal)) ? preferredPortal : list[0];
          navigate(DASH[target] ?? "/", { replace: true });
          return;
        }
      } catch {
        // fall through to legacy routing
      }
      // Fallback legacy si la función no resuelve.
      if (role === "lister") navigate("/agencias/dashboard", { replace: true });
      else if (role === "investor") navigate("/cliente/dashboard", { replace: true });
      else if (role === "admin" || role === "team") navigate("/admin", { replace: true });
      else navigate("/", { replace: true });
    }, 800);
  }, [user, role, loading, navigate]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-almond px-6 text-center">
      <div className="max-w-md">
        {!errored && (
          <>
            <h1 className="text-3xl font-serif text-primary mb-4">{t('authFinish.signingIn', { defaultValue: 'Iniciando sesión…' })}</h1>
            <p>{t('authFinish.validating', { defaultValue: 'Validando tu enlace mágico.' })}</p>
          </>
        )}
        {errored && (
          <>
            <h1 className="text-3xl font-serif text-primary mb-4">{t('authFinish.errorTitle', { defaultValue: 'Algo no va bien' })}</h1>
            <p className="text-red-700">{t('authFinish.errorBody', { defaultValue: 'El enlace ha expirado o ya se usó.' })}</p>
            <a href={preferredPortal === "agencias" ? portalPath("agencias") : "/agencias"} className="inline-block mt-4 underline text-primary">
              {t('authFinish.backLogin', { defaultValue: 'Volver al login' })}
            </a>
          </>
        )}
      </div>
    </div>
  );
}
