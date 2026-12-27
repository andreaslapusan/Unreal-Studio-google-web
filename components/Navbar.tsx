import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useCurrency } from '../App';
import { CURRENCIES } from '../constants';
import { bookingLink } from '../lib/bookingLink';
import LanguageSwitcher from './LanguageSwitcher';
import { useAuth } from '../lib/auth-context';
import BrandLogo from './BrandLogo';
import { useLangPath } from './LocaleRoute';

const Navbar: React.FC = () => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
  const [footerVisible, setFooterVisible] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { currency, setCurrency } = useCurrency();
  const location = useLocation();
  const lp = useLangPath();
  const { user, role, signOut } = useAuth();

  // Para admin/team mandamos al hub /admin desde donde se accede a Marketing,
  // Portal Manager, propiedades, blog, etc. Solo lister/investor tienen
  // dashboards monolíticos directos.
  const dashboardPath = role === 'admin' || role === 'team'
    ? '/admin'
    : role === 'lister'
      ? '/agencias/dashboard'
      : role === 'investor'
        ? '/cliente/dashboard'
        : '/admin/login';

  useEffect(() => {
    const handleScroll = () => {
      // Ocultar header y mostrar botón flotante al bajar 50px
      setIsScrolled(window.scrollY > 50);
    };

    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  // Ocultar el botón flotante cuando el footer entra en viewport, para que NUNCA
  // tape los enlaces inferiores del footer (Privacidad/Términos/Clientes/etc.).
  useEffect(() => {
    const footer = document.querySelector('footer');
    if (!footer || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => setFooterVisible(entries[0]?.isIntersecting ?? false),
      { rootMargin: '0px 0px -40px 0px', threshold: 0 }
    );
    observer.observe(footer);
    return () => observer.disconnect();
  }, [location.pathname]);

  // Bloquear scroll cuando el menú está abierto
  useEffect(() => {
    if (isMenuOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'unset';
    }
    return () => { document.body.style.overflow = 'unset'; };
  }, [isMenuOpen]);

  // Con el menú abierto, el resto de la página queda inerte (Tab no sale del menú). Si la pantalla
  // pasa a escritorio, donde el menú no se ve, se cierra.
  const menuRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!isMenuOpen) return;
    const rest = [...menuRef.current!.parentElement!.children].filter((el) => el !== menuRef.current) as HTMLElement[];
    rest.forEach((el) => { el.inert = true; });
    const desktop = window.matchMedia('(min-width: 1024px)');
    const onDesktop = () => setIsMenuOpen(false);
    desktop.addEventListener('change', onDesktop);
    return () => {
      rest.forEach((el) => { el.inert = false; });
      desktop.removeEventListener('change', onDesktop);
    };
  }, [isMenuOpen]);

  const settingsRef = useRef<HTMLDivElement>(null);
  const settingsBtnRef = useRef<HTMLButtonElement>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  // flushSync: el botón sigue inerte (no enfocable) hasta que el menú se cierra de verdad.
  const closeMenu = () => { flushSync(() => setIsMenuOpen(false)); menuBtnRef.current?.focus(); };

  // Escape cierra el menú o el panel abierto; el panel también se cierra al pulsar fuera.
  useEffect(() => {
    if (!isMenuOpen && !settingsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (isMenuOpen) closeMenu();
      if (settingsOpen) { setSettingsOpen(false); settingsBtnRef.current?.focus(); }
    };
    const onPointer = (e: PointerEvent) => {
      if (!settingsRef.current?.contains(e.target as Node)) setSettingsOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [isMenuOpen, settingsOpen]);

  const { t } = useTranslation();
  const navLinks = [
    { name: t('nav.home'), path: '/' },
    { name: t('nav.projects'), path: '/proyectos' },
    { name: t('nav.faq'), path: '/faq' },
    { name: t('nav.blog'), path: '/blog' },
    { name: t('nav.contact'), path: '/contacto' },
    // { name: t('nav.agencies'), path: '/agencias' }, // OCULTO temporalmente (Andreas, 2026-06-18)
  ];

  return (
    <>
      {/* Header Fijo con efecto de desvanecimiento */}
      <nav 
        className={`fixed top-0 left-0 right-0 w-full px-4 py-4 md:px-12 md:py-6 flex justify-between items-center z-50 bg-almond transition-all duration-500 ease-in-out ${
          isScrolled 
            ? 'opacity-0 -translate-y-4 blur-sm pointer-events-none' 
            : 'opacity-100 translate-y-0'
        }`}
      >
        <Link to={lp("/")} className="flex items-center shrink-0">
          <BrandLogo imgClassName="h-9 md:h-11 w-auto object-contain" textClassName="font-serif text-2xl md:text-3xl font-bold text-primary tracking-tighter" />
        </Link>

        {/* Menu Links - Hidden on Mobile AND Tablet, Visible on Large Screens */}
        <div className="hidden lg:flex items-center space-x-10 text-xs font-bold uppercase tracking-widest text-primary/70">
          {navLinks.map((link) => (
            <NavLink
              key={link.path}
              to={lp(link.path)}
              end={link.path === '/'}
              className={({ isActive }) => `hover:text-primary transition pb-1 ${
                isActive ? 'text-primary border-b-2 border-primary' : ''
              }`}
            >
              {link.name}
            </NavLink>
          ))}
        </div>

        <div className="flex items-center gap-2 md:gap-4">
          {/* Idioma + Divisa (popover desktop ≥lg, accesible en menú hamburguesa en móvil/tablet) */}
          <div
            ref={settingsRef}
            className="relative hidden lg:block"
            // Al salir con el teclado. relatedTarget null (clic en zona no enfocable, Safari) no cierra: de eso se ocupa pointerdown.
            onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setSettingsOpen(false); }}
          >
            <button
              ref={settingsBtnRef}
              type="button"
              onClick={() => setSettingsOpen(!settingsOpen)}
              aria-expanded={settingsOpen}
              className="w-9 h-9 flex items-center justify-center rounded-full bg-white/60 hover:bg-white border border-primary/10 text-primary transition"
              title={t('fix.nav.languageAndCurrency')}
              aria-label={t('fix.nav.languageAndCurrency')}
            >
              <span translate="no" className="material-symbols-outlined text-[20px]">language</span>
            </button>
            {settingsOpen && (
              <div className="absolute right-0 mt-2 w-56 bg-white border border-primary/10 rounded-xl shadow-2xl py-3 px-3 z-50 space-y-3">
                <div>
                  <p className="text-[10px] uppercase tracking-widest text-primary/40 font-black mb-2">{t('fix.nav.language')}</p>
                  <LanguageSwitcher />
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-widest text-primary/40 font-black mb-2">{t('fix.nav.currency')}</p>
                  <select
                    value={currency}
                    onMouseDown={(e) => e.stopPropagation()}
                    onChange={(e) => setCurrency(e.target.value as any)}
                    className="w-full bg-white border border-primary/10 rounded-full px-3 py-1.5 text-xs font-bold text-primary focus:ring-0 cursor-pointer hover:bg-primary/5 transition"
                  >
                    {CURRENCIES.map(c => (
                      <option key={c.code} value={c.code}>{c.code} ({c.symbol})</option>
                    ))}
                  </select>
                </div>
              </div>
            )}
          </div>

          {/* CTA fijo "Agendar llamada" de arriba-derecha RETIRADO (Globalitae 2026-10-13).
              El contacto se canaliza por el botón flotante de WhatsApp (bottom-right). */}

          {/* Hamburger Menu - Visible on Mobile AND Tablet (Hidden on LG+) */}
          <button 
            ref={menuBtnRef}
            type="button"
            onClick={() => setIsMenuOpen(!isMenuOpen)}
            aria-label={t('fix.nav.openMenu')}
            aria-expanded={isMenuOpen}
            className="lg:hidden flex items-center justify-center p-2 text-primary"
          >
            <span translate="no" className="material-symbols-outlined text-3xl">menu</span>
          </button>
        </div>
      </nav>

      {/* Menú Móvil / Tablet - Se muestra hasta LG */}
      {isMenuOpen && (
        <div ref={menuRef} className="fixed inset-0 z-[80] bg-[#F3E5D8] lg:hidden flex flex-col animate-in fade-in duration-300">
          {/* Cabecera del Menú Móvil - Alineada exactamente con el Navbar */}
          <div className="flex justify-between items-center px-4 py-4 md:px-12 border-b border-primary/5 shrink-0">
              <Link to={lp("/")} onClick={() => setIsMenuOpen(false)} className="flex items-center shrink-0">
                <BrandLogo imgClassName="h-9 md:h-11 w-auto object-contain" textClassName="font-serif text-2xl md:text-3xl font-bold text-primary tracking-tighter" />
              </Link>
              <button type="button" autoFocus onClick={closeMenu} aria-label={t('fix.nav.closeMenu')} className="text-primary p-2 flex items-center justify-center bg-primary/5 rounded-full">
                <span translate="no" className="material-symbols-outlined text-3xl">close</span>
              </button>
          </div>
          
          {/* Contenido del Menú */}
          <div className="flex flex-col items-center justify-start flex-grow pt-10 md:pt-16 pb-10 px-6">
            <nav className="flex flex-col items-center gap-y-4 md:gap-y-5">
              {navLinks.map((link) => (
                <NavLink
                  key={link.path}
                  to={lp(link.path)}
                  end={link.path === '/'}
                  onClick={() => setIsMenuOpen(false)}
                  className={({ isActive }) => `text-xl md:text-2xl font-black uppercase tracking-wider ${isActive ? 'text-primary' : 'text-primary/50'} hover:text-primary transition-colors`}
                >
                  {link.name}
                </NavLink>
              ))}
            </nav>

            {/* Idioma + Divisa dentro del menú lateral */}
            <div className="w-full max-w-xs flex flex-col items-center gap-3 pt-6 mt-8 border-t border-primary/10">
              <div className="flex items-center gap-3">
                <LanguageSwitcher />
                <select
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as any)}
                  className="bg-white border border-primary/10 rounded-full px-3 py-1.5 text-[11px] font-bold text-primary focus:ring-0 cursor-pointer hover:bg-primary/5 transition"
                >
                  {CURRENCIES.map(c => (
                    <option key={c.code} value={c.code}>{c.code} ({c.symbol})</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Botón Agendar en el Menú */}
            <a
              href={bookingLink({ medium: 'cta_mobile_menu' })}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setIsMenuOpen(false)}
              className="bg-primary text-white px-8 py-3.5 rounded-full font-bold text-sm uppercase tracking-widest shadow-xl flex items-center gap-2.5 mt-6 whitespace-nowrap w-full justify-center max-w-xs"
            >
              <span>{t('nav.scheduleCall')}</span>
              <span translate="no" className="material-symbols-outlined text-base">arrow_forward</span>
            </a>
          </div>
        </div>
      )}

      {/* Espaciador para compensar el header fijo */}
      <div className="h-20 md:h-28 w-full bg-almond transition-colors duration-300"></div>

      {/* CTA flotante "Agendar llamada" (bottom-center, deslizante) RETIRADO
          (Globalitae 2026-10-13). El contacto va por el botón flotante de WhatsApp. */}
    </>
  );
};

export default Navbar;