import React, { useState, useEffect, useRef } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { recordFormSubmit } from '../lib/attribution';
import { trackLead } from '../lib/fbPixel';
import { gtmGenerateLead, gtmWhatsappClick } from '../lib/gtm';
import { usePageMeta } from '../components/PageMeta';
import { whatsappUrl } from '../constants';
import { useLangPath } from '../components/LocaleRoute';

const SAVE_LIMIT_MS = 15_000;

const Contact: React.FC = () => {
  const { t } = useTranslation();
  const lp = useLangPath();
  usePageMeta({ title: t('contact.title'), description: t('contact.metaDescription') });
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    phone: '',
    // Translation keys, not texts: the menus show the same choice after a language change.
    reason: 'diversify',
    budget: 'b50to100',
    timeframe: 'asap',
    message: ''
  });
  // Tras enviar: guardamos la URL de WhatsApp para (a) confirmar al usuario y
  // (b) ofrecer un enlace manual si el navegador bloqueó la pestaña emergente.
  // saved: null = guardando, true = lead guardado, false = no se guardó (se puede reintentar).
  const [sent, setSent] = useState<{ url: string; blocked: boolean; saved: boolean | null } | null>(null);
  const countedLead = useRef('');
  const [noContact, setNoContact] = useState(false);
  const locked = !!sent && sent.saved !== false;
  // El aviso está encima del formulario: en móvil quedaba fuera de pantalla al pulsar el botón.
  const noticeRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (sent) noticeRef.current?.scrollIntoView({ block: 'center' }); }, [sent]);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = formData.name.trim();
    if (locked || !name) return;
    // Without either of them nobody can answer and ghl-sync skips the lead (the email format is checked by the input).
    if (!formData.email && formData.phone.replace(/\D/g, '').length < 7) {
      setNoContact(true);
      (e.currentTarget.elements.namedItem('email') as HTMLElement).focus();
      return;
    }

    const enquiry = (reason: string, budget: string, timeframe: string, message: string) =>
      `${reason}: ${t(`contact.reasons.${formData.reason}`)}\n` +
      `${budget}: ${t(`contact.budgets.${formData.budget}`)}\n` +
      `${timeframe}: ${t(`contact.tf.${formData.timeframe}`)}` +
      (formData.message ? `\n${message}: ${formData.message}` : '');

    // Sync to GHL via lead_attributions → ghl-sync trigger. Always writes
    // (not just when UTM stored), so direct form fills also create a
    // GHL contact with email/phone for follow-up. Awaited only after
    // opening WhatsApp, so a slow Supabase call doesn't block the redirect.
    const saving = recordFormSubmit({
      name,
      email: formData.email || null,
      phone: formData.phone.trim() || null,
      message: enquiry('Motivo', 'Presupuesto', 'Plazo', 'Mensaje'), // CRM note: the team reads the same labels for every language
      defaultSource: 'web_form_contacto',
    });

    // El formulario ahora redirige a WhatsApp del asesor (no email). El lead queda
    // registrado en GHL via recordFormSubmit (arriba) + la conversación entra por GHL WhatsApp.
    gtmWhatsappClick({ source: 'contact_form' });

    const text =
      `${t('whatsappText.contactIntro', { name })}\n` +
      (formData.email ? `Email: ${formData.email}\n` : '') +
      (formData.phone ? `${t('whatsappText.phone')}: ${formData.phone}\n` : '') +
      enquiry(t('whatsappText.reason'), t('whatsappText.budget'), t('whatsappText.timeframe'), t('whatsappText.message'));

    const url = whatsappUrl(text);

    const win = window.open(url, '_blank');
    setSent({ url, blocked: !win, saved: null });
    // url = this enquiry: a late answer never touches the notice of another one, nor undoes a confirmed save.
    const settle = (saved: boolean) => setSent((s) => (s?.url === url && !s.saved ? { ...s, saved } : s));
    // Race, not AbortSignal.timeout (missing in Safari < 16). Only the notice has a limit: phones freeze this page
    // while WhatsApp is open, so the confirmation may arrive after it and still counts.
    settle(await Promise.race([saving, new Promise<boolean>((ok) => setTimeout(() => ok(false), SAVE_LIMIT_MS))]));
    // One lead per enquiry, even if a retry saved it twice.
    if (!(await saving) || countedLead.current === url) return;
    countedLead.current = url;
    settle(true);
    trackLead({ content_name: 'Contact form', content_category: 'web_form_contacto' });
    gtmGenerateLead({ form_id: 'contact', form_destination: 'whatsapp' });
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value
    });
    if (e.target.name === 'email' || e.target.name === 'phone') setNoContact(false);
    // Datos distintos = envío nuevo: se retira el aviso anterior y se desbloquea el botón.
    setSent((s) => (s?.saved === null ? s : null));
  };

  return (
    <div className="bg-almond transition-colors duration-300 min-h-screen">
      <main className="px-6 md:px-12 pt-4 md:pt-16 pb-24">
        <div className="max-w-4xl mx-auto text-center mb-20">
          <h1 className="text-5xl md:text-7xl leading-tight text-primary mb-8">
            {t('contact.heroTitle1')} <br className="hidden md:block" />{t('contact.heroTitle2')}
          </h1>
          <p className="text-lg md:text-xl text-primary/70 font-light max-w-2xl mx-auto leading-relaxed">
            {t('contact.heroSubtitle')}
          </p>
        </div>

        <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start text-left">
          
          {/* Formulario de Contacto / WhatsApp Generator */}
          <div className="lg:col-span-7 bg-white rounded-[2rem] md:rounded-[2.5rem] p-6 md:p-12 shadow-2xl border border-primary/5 relative overflow-clip">
             <div className="absolute top-0 right-0 w-32 h-32 bg-primary/5 rounded-bl-[100%] -mr-8 -mt-8 z-0"></div>
             
             <div className="relative z-10 mb-8">
                <div className="flex items-center gap-4 mb-6">
                    <div className="w-12 h-12 bg-[#25D366] text-white rounded-2xl flex items-center justify-center shadow-lg rotate-3 shrink-0">
                        <span translate="no" className="material-symbols-outlined">chat</span>
                    </div>
                    <h2 className="text-2xl md:text-3xl text-primary font-serif">{t('contact.formTitle')}</h2>
                </div>
                <p className="text-sm text-gray-500 font-medium mb-8">
                  {t('contact.formIntro')}
                </p>

                {sent && (
                  <div ref={noticeRef} role="status" className={`mb-6 rounded-2xl border p-5 ${sent.saved === false ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-green-200 bg-green-50 text-green-700'}`}>
                    <p className="font-bold flex items-center gap-2">
                      <span translate="no" className="material-symbols-outlined">{sent.saved === null ? 'hourglass_top' : sent.saved ? 'check_circle' : 'warning'}</span>
                      {sent.saved === null ? t('contact.savingTitle') : sent.saved ? t('contact.successTitle', '¡Perfecto! Hemos recibido tus datos.') : t('contact.saveFailedTitle')}
                    </p>
                    <p className="text-sm opacity-80 mt-1">
                      {sent.blocked
                        ? t('contact.successBlockedWa', 'Tu navegador no pudo abrir WhatsApp. Toca el botón para hablar con un asesor:')
                        : t('contact.successBodyWa', 'Te hemos abierto WhatsApp para hablar con un asesor. Si no se abrió, usa el botón:')}
                    </p>
                    <a href={sent.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 mt-3 bg-[#25D366] text-white px-5 py-2.5 rounded-full font-bold text-sm hover:bg-[#20bd5a] transition">
                      <span translate="no" className="material-symbols-outlined text-base">chat</span>{t('contact.openWhatsappBtn', 'Abrir WhatsApp')}
                    </a>
                  </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-6">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="space-y-2">
                      <label htmlFor="contact-name" className="text-[10px] font-black uppercase tracking-widest text-primary/60 ml-1">{t('contact.fullName')}</label>
                      <input
                        type="text"
                        id="contact-name"
                        name="name"
                        required
                        pattern=".*\S.*"
                        title={t('contact.nameRequired')}
                        value={formData.name}
                        onChange={handleChange}
                        placeholder={t('contact.fullNamePlaceholder')}
                        className="w-full bg-gray-50 border border-gray-100 rounded-xl px-4 py-3 text-primary font-bold focus:ring-2 focus:ring-primary/20 outline-none transition"
                      />
                    </div>
                    <div className="space-y-2">
                      <label htmlFor="contact-email" className="text-[10px] font-black uppercase tracking-widest text-primary/60 ml-1">{t('contact.emailOptional', { defaultValue: 'Email (opcional)' })}</label>
                      <input
                        type="email"
                        id="contact-email"
                        name="email"
                        pattern="[^@\s]+@[^@\s]+\.[^@\s]+"
                        title={t('agencyFunnel.signup.invalid_email')}
                        aria-invalid={noContact}
                        aria-describedby="contact-either"
                        value={formData.email}
                        onChange={handleChange}
                        placeholder={t('fix.contact.emailPlaceholder')}
                        className="w-full bg-gray-50 border border-gray-100 rounded-xl px-4 py-3 text-primary font-bold focus:ring-2 focus:ring-primary/20 outline-none transition"
                      />
                    </div>
                  </div>

                  {/* key: a new node, so screen readers announce the alert. */}
                  <p id="contact-either" key={String(noContact)} role={noContact ? 'alert' : undefined} className={`text-sm ml-1 ${noContact ? 'text-red-600 font-bold' : 'text-gray-500'}`}>{t('contact.emailOrPhone')}</p>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="space-y-2">
                      <label htmlFor="contact-phone" className="text-[10px] font-black uppercase tracking-widest text-primary/60 ml-1">{t('contact.phoneLabel')}</label>
                      <input
                        type="tel"
                        id="contact-phone"
                        name="phone"
                        aria-invalid={noContact}
                        aria-describedby="contact-either"
                        value={formData.phone}
                        onChange={handleChange}
                        placeholder={t('fix.contact.phonePlaceholder')}
                        className="w-full bg-gray-50 border border-gray-100 rounded-xl px-4 py-3 text-primary font-bold focus:ring-2 focus:ring-primary/20 outline-none transition"
                      />
                    </div>
                    <div className="space-y-2">
                      <label htmlFor="contact-reason" className="text-[10px] font-black uppercase tracking-widest text-primary/60 ml-1">{t('contact.reason')}</label>
                      <div className="relative">
                        <select
                            id="contact-reason"
                            name="reason"
                            value={formData.reason}
                            onChange={handleChange}
                            className="w-full bg-gray-50 border border-gray-100 rounded-xl px-4 py-3 text-primary font-bold focus:ring-2 focus:ring-primary/20 outline-none transition appearance-none cursor-pointer bg-none"
                        >
                          <option value="diversify">{t('contact.reasons.diversify')}</option>
                          <option value="roi">{t('contact.reasons.roi')}</option>
                          <option value="vacation">{t('contact.reasons.vacation')}</option>
                          <option value="retirement">{t('contact.reasons.retirement')}</option>
                        </select>
                        <span translate="no" className="material-symbols-outlined absolute right-4 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none">expand_more</span>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="space-y-2">
                       <label htmlFor="contact-budget" className="text-[10px] font-black uppercase tracking-widest text-primary/60 ml-1">{t('contact.budget')}</label>
                       <div className="relative">
                         <select
                            id="contact-budget"
                            name="budget"
                            value={formData.budget}
                            onChange={handleChange}
                            className="w-full bg-gray-50 border border-gray-100 rounded-xl px-4 py-3 text-primary font-bold focus:ring-2 focus:ring-primary/20 outline-none transition appearance-none cursor-pointer bg-none"
                         >
                           <option value="under50">{t('contact.budgets.under50')}</option>
                           <option value="b50to100">{t('contact.budgets.b50to100')}</option>
                           <option value="b100to250">{t('contact.budgets.b100to250')}</option>
                           <option value="b250to500">{t('contact.budgets.b250to500')}</option>
                           <option value="over500">{t('contact.budgets.over500')}</option>
                         </select>
                         <span translate="no" className="material-symbols-outlined absolute right-4 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none">expand_more</span>
                       </div>
                    </div>
                    <div className="space-y-2">
                       <label htmlFor="contact-timeframe" className="text-[10px] font-black uppercase tracking-widest text-primary/60 ml-1">{t('contact.timeframe')}</label>
                       <div className="relative">
                         <select
                            id="contact-timeframe"
                            name="timeframe"
                            value={formData.timeframe}
                            onChange={handleChange}
                            className="w-full bg-gray-50 border border-gray-100 rounded-xl px-4 py-3 text-primary font-bold focus:ring-2 focus:ring-primary/20 outline-none transition appearance-none cursor-pointer bg-none"
                         >
                           <option value="asap">{t('contact.tf.asap')}</option>
                           <option value="m1">{t('contact.tf.m1')}</option>
                           <option value="m3">{t('contact.tf.m3')}</option>
                           <option value="exploring">{t('contact.tf.exploring')}</option>
                         </select>
                         <span translate="no" className="material-symbols-outlined absolute right-4 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none">expand_more</span>
                       </div>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <label htmlFor="contact-message" className="text-[10px] font-black uppercase tracking-widest text-primary/60 ml-1">{t('contact.message')}</label>
                    <textarea
                      id="contact-message"
                      name="message"
                      value={formData.message}
                      onChange={handleChange}
                      placeholder={t('contact.messagePlaceholder')}
                      rows={3}
                      className="w-full bg-gray-50 border border-gray-100 rounded-xl px-4 py-3 text-primary font-medium focus:ring-2 focus:ring-primary/20 outline-none transition resize-none"
                    />
                  </div>

                  <button 
                    type="submit"
                    disabled={locked}
                    className="w-full bg-[#25D366] hover:bg-[#20bd5a] text-white py-4 rounded-xl font-bold text-sm uppercase tracking-widest shadow-xl flex items-center justify-center gap-3 transition-all transform hover:scale-[1.02] disabled:opacity-50 disabled:pointer-events-none"
                  >
                    <span>{t('contact.submit')}</span>
                    {/* SVG Send Icon */}
                    <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg>
                  </button>
                  
                  <p className="text-[10px] text-center text-gray-400">
                    <Trans i18nKey="contact.privacyNote" components={{ a: <a href={lp('/privacidad')} target="_blank" rel="noopener noreferrer" className="underline" /> }} />
                  </p>
                </form>
             </div>
          </div>

          <div className="lg:col-span-5 flex flex-col gap-6">
            {/* Información de contacto estática */}
            <div className="bg-[#EBE0D3] rounded-[2.5rem] p-8 border border-primary/5">
              <h3 className="text-xl font-bold text-primary mb-6 flex items-center gap-2">
                <span translate="no" className="material-symbols-outlined text-orange-600">bolt</span> {t('contact.directChannels')}
              </h3>
              <div className="space-y-4">
                <a className="flex items-center gap-4 p-4 bg-white/60 rounded-2xl hover:bg-white transition group" href={whatsappUrl()} target="_blank" rel="noopener noreferrer" onClick={() => gtmWhatsappClick({ source: 'contact_channels' })}>
                  <div className="bg-[#25D366]/15 p-3 rounded-full group-hover:bg-[#25D366] group-hover:text-white transition text-[#1da851]">
                    <span translate="no" className="material-symbols-outlined text-xl">chat</span>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase font-bold text-gray-500">WhatsApp</p>
                    <span className="font-medium text-primary">+34 684 73 33 61</span>
                  </div>
                </a>
              </div>
            </div>

            {/* Madrid Office */}
            <div className="bg-white p-8 rounded-[2.5rem] shadow-lg border border-primary/5 flex flex-col">
              <div className="flex items-start justify-between mb-4">
                <div>
                  <h4 className="font-bold text-xl text-primary">{t('fix.contact.madridCity')}</h4>
                  <p className="text-[10px] uppercase font-bold tracking-widest text-gray-400 mt-1">{t('contact.hqLabel')}</p>
                </div>
                <div className="w-12 h-12 rounded-full overflow-hidden border border-gray-100 shadow-sm">
                  <img alt="Madrid" className="w-full h-full object-cover grayscale opacity-80" src="https://images.unsplash.com/photo-1539037116277-4db20889f2d4?auto=format&fit=crop&q=80&w=200&h=200" />
                </div>
              </div>
              <p className="text-sm text-gray-500 font-light mb-6 leading-relaxed">
{t('fix.contact.madridAddressLine1')}<br />{t('fix.contact.madridAddressLine2')}
              </p>
              <a 
                className="inline-flex items-center text-[10px] font-bold uppercase tracking-widest text-primary border-b border-primary/20 pb-1 hover:border-primary transition w-fit" 
                href="https://maps.app.goo.gl/abmGvNJzsbuM3pxr5?g_st=ic" 
                target="_blank" 
                rel="noopener noreferrer"
              >
                {t('contact.viewLocation')} <span translate="no" className="material-symbols-outlined text-sm ml-1">north_east</span>
              </a>
            </div>

            {/* Bali Office */}
            <div className="bg-white p-8 rounded-[2.5rem] shadow-lg border border-primary/5 flex flex-col">
              <div className="flex items-start justify-between mb-4">
                <div>
                  <h4 className="font-bold text-xl text-primary">{t('fix.contact.baliCity')}</h4>
                  <p className="text-[10px] uppercase font-bold tracking-widest text-gray-400 mt-1">{t('contact.asiaLabel')}</p>
                </div>
                <div className="w-12 h-12 rounded-full overflow-hidden border border-gray-100 shadow-sm">
                  <img alt="Bali" className="w-full h-full object-cover grayscale opacity-80" src="https://images.unsplash.com/photo-1537996194471-e657df975ab4?auto=format&fit=crop&q=80&w=200&h=200" />
                </div>
              </div>
              <p className="text-sm text-gray-500 font-light mb-6 leading-relaxed">
{t('fix.contact.baliAddressLine1')}<br />{t('fix.contact.baliAddressLine2')}
              </p>
              <a 
                className="inline-flex items-center text-[10px] font-bold uppercase tracking-widest text-primary border-b border-primary/20 pb-1 hover:border-primary transition w-fit" 
                href="https://maps.app.goo.gl/bnYDvKsJu7GWdUfA8?g_st=ic" 
                target="_blank" 
                rel="noopener noreferrer"
              >
                {t('contact.viewLocation')} <span translate="no" className="material-symbols-outlined text-sm ml-1">north_east</span>
              </a>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};

export default Contact;