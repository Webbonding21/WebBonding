// src/pages/LandingUsa.jsx
// High-converting English landing page for US paid campaigns (/usa).
// Short form (Name, Company/Industry, City FL/TX/Other, Phone & Email) + interactive 20-min Zoom day/time picker.
// Saves directly to Supabase web_bonding.leads via crear_lead() (triggers push to /admin/leads)
// and fires Meta Pixel Lead + Schedule events on the Thank You confirmation screen.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import {
  FiArrowLeft,
  FiArrowRight,
  FiCalendar,
  FiCheck,
  FiClock,
  FiDownload,
  FiVideo,
  FiX,
} from 'react-icons/fi';
import { SiWhatsapp } from 'react-icons/si';
import { guardarLead } from '../lib/privacidad';
import { generarEventId, initMetaPixel, trackMetaEvent } from '../lib/metaPixel';
import '../assets/LandingUsa.css';

const WA_PHONE = '584220579731';

const STATES = [
  { id: 'FL', label: 'Florida (FL)', tz: 'ET', placeholder: 'Miami, Orlando, Tampa...' },
  { id: 'TX', label: 'Texas (TX)', tz: 'CT', placeholder: 'Austin, Houston, Dallas...' },
  { id: 'US', label: 'Other State', tz: 'ET', placeholder: 'City, State (e.g. Atlanta, GA)' },
];

const TIMEZONES = {
  ET: { short: 'ET', label: 'Eastern (FL / NY)', offsetHours: -5 },
  CT: { short: 'CT', label: 'Central (TX)', offsetHours: -6 },
};

const SLOT_HOURS = [
  { h: 9, m: 0, label: '9:00 AM' },
  { h: 10, m: 0, label: '10:00 AM' },
  { h: 11, m: 0, label: '11:00 AM' },
  { h: 13, m: 0, label: '1:00 PM' },
  { h: 14, m: 30, label: '2:30 PM' },
  { h: 16, m: 0, label: '4:00 PM' },
  { h: 17, m: 30, label: '5:30 PM' },
];

const US_APPS = [
  {
    id: 'riko',
    name: 'Riko',
    cat: 'On-Demand Delivery + Merchant POS',
    desc: 'Full multi-vendor ordering app for customers, real-time rider tracking, merchant POS with inventory, and centralized admin dashboard.',
    tags: ['iOS & Android', 'Live Dispatch', 'Merchant POS'],
    shots: [
      '/img/apps/riko/01-inicio.webp',
      '/img/apps/riko/02-comercios.webp',
      '/img/apps/riko/03-comercio-menu.webp',
      '/img/apps/riko/05-mapa.webp',
    ],
  },
  {
    id: 'nobu',
    name: 'Nobu Fit',
    cat: 'Fitness, AI Coaching & E-Commerce',
    desc: 'Custom workout plans, progress tracking, trainer portal, and built-in rewards store published natively on the App Store and Google Play.',
    tags: ['App Store & Play', 'AI Routines', 'In-App Store'],
    shots: [
      '/img/apps/nobu-fit/01-rutinas-personalizadas.webp',
      '/img/apps/nobu-fit/02-tienda-y-recompensas.webp',
      '/img/apps/nobu-fit/03-elige-tu-perfil.webp',
      '/img/apps/nobu-fit/04-login.webp',
    ],
  },
  {
    id: 'farmacia',
    name: 'Farmacia Libertad',
    cat: 'Retail Commerce + Inventory & POS',
    desc: '2,300+ live SKUs with instant mobile checkout, batch inventory control, cashier terminal, and automated stock sync.',
    tags: ['2,300+ Products', 'Instant Checkout', 'ERP & POS'],
    shots: [
      '/img/apps/farmacia-libertad/01-inicio.webp',
      '/img/apps/farmacia-libertad/02-catalogo.webp',
      '/img/apps/farmacia-libertad/03-producto.webp',
      '/img/apps/farmacia-libertad/04-carrito.webp',
    ],
  },
  {
    id: 'cantera',
    name: 'Cantera',
    cat: 'Sports Academy SaaS & Auto-Billing',
    desc: 'Member portal, automated monthly tuition billing, parent notifications, and live tournament scoreboards built for multi-club scale.',
    tags: ['Recurring Billing', 'Member Portal', 'Live Scores'],
    shots: [
      '/img/apps/cantera/01-inicio-movil.webp',
      '/img/apps/cantera/02-torneo-en-vivo.webp',
      '/img/apps/cantera/03-tabla-de-posiciones.webp',
    ],
  },
  {
    id: 'llegate',
    name: 'Llegate',
    cat: 'Ride-Hailing Dual Mobile App',
    desc: 'Passenger and driver mobile apps with live GPS routing, automated driver payouts, and full fleet operations control.',
    tags: ['Passenger + Driver', 'Live GPS', 'Fleet Admin'],
    shots: [
      '/img/apps/llegate/01-elige-como-usar.webp',
      '/img/apps/llegate/02-gana-con-tu-vehiculo.webp',
      '/img/apps/llegate/03-pagos.webp',
    ],
  },
];

function buildNextWorkingDays(count = 6) {
  const days = [];
  const now = new Date();
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  // If it's past 4:00 PM local time, start from tomorrow so every shown day has fresh slots
  if (now.getHours() >= 16) {
    cursor.setDate(cursor.getDate() + 1);
  }
  while (days.length < count) {
    if (cursor.getDay() !== 0) { // Skip Sundays
      const iso = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(cursor.getDate()).padStart(2, '0')}`;
      days.push({
        iso,
        year: cursor.getFullYear(),
        month: cursor.getMonth() + 1,
        day: cursor.getDate(),
        weekday: cursor.toLocaleDateString('en-US', { weekday: 'short' }),
        monthName: cursor.toLocaleDateString('en-US', { month: 'short' }),
        fullLabel: cursor.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
        isToday:
          cursor.getFullYear() === now.getFullYear()
          && cursor.getMonth() === now.getMonth()
          && cursor.getDate() === now.getDate(),
      });
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}

function formatUtcStamp(dayObj, hour, minute, tzKey) {
  // Convert wall-clock ET (-5) or CT (-6) to UTC YYYYMMDDTHHMMSSZ for Google Calendar / .ics
  const offset = TIMEZONES[tzKey].offsetHours;
  const utcMs = Date.UTC(dayObj.year, dayObj.month - 1, dayObj.day, hour - offset, minute, 0);
  const start = new Date(utcMs);
  const end = new Date(utcMs + 20 * 60 * 1000);
  const fmt = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return { startStr: fmt(start), endStr: fmt(end) };
}

function downloadIcs({ dayObj, slot, tz, name, company }) {
  const { startStr, endStr } = formatUtcStamp(dayObj, slot.h, slot.m, tz);
  const uid = `wb-zoom-${Date.now()}@webbonding.net`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Web Bonding//US Zoom Demo//EN',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${startStr}`,
    `DTSTART:${startStr}`,
    `DTEND:${endStr}`,
    `SUMMARY:Web Bonding · 20-Min Custom App Demo (${company || name})`,
    'DESCRIPTION:Your 20-minute live Zoom walkthrough with Web Bonding. We will send your private Zoom link before the call.',
    'LOCATION:Zoom Video Call',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const blob = new Blob([lines], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `WebBonding-Zoom-Demo-${dayObj.iso}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function ZoomBookingForm() {
  const days = useMemo(() => buildNextWorkingDays(6), []);
  const [step, setStep] = useState(1); // 1: Short details, 2: Day & Time picker, 3: Confirmed Thank You
  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [stateCode, setStateCode] = useState('FL');
  const [city, setCity] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [consent, setConsent] = useState(true);

  const [tz, setTz] = useState('ET');
  const [selectedDayIso, setSelectedDayIso] = useState(days[0]?.iso || '');
  const [selectedSlotLabel, setSelectedSlotLabel] = useState('11:00 AM');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [booked, setBooked] = useState(null);

  const pixelFired = useRef(false);
  const selectedState = STATES.find((s) => s.id === stateCode) || STATES[0];
  const selectedDay = days.find((d) => d.iso === selectedDayIso) || days[0];
  const selectedSlot = SLOT_HOURS.find((s) => s.label === selectedSlotLabel) || SLOT_HOURS[2];

  // Fire Meta Pixel Lead + Schedule once on the Thank You confirmation screen
  useEffect(() => {
    if (booked && !pixelFired.current) {
      pixelFired.current = true;
      trackMetaEvent(
        'Lead',
        {
          content_name: 'US Landing 20-Min Zoom',
          content_category: booked.stateLabel,
          currency: 'USD',
          value: 0,
        },
        generarEventId('lead_us'),
      );
      trackMetaEvent(
        'Schedule',
        {
          content_name: '20-Min Zoom Demo',
          content_category: booked.citySummary,
        },
        generarEventId('zoom_us'),
      );
    } else if (!booked) {
      pixelFired.current = false;
    }
  }, [booked]);

  const handleStatePick = (st) => {
    setStateCode(st.id);
    setTz(st.tz);
    if (error) setError('');
  };

  const isSlotPast = (dayObj, slot) => {
    if (!dayObj?.isToday) return false;
    const now = new Date();
    return slot.h < now.getHours() + 1;
  };

  const handleNext = (e) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      setError('Please enter your full name.');
      return;
    }
    if (company.trim().length < 2) {
      setError('Please enter your company name or industry.');
      return;
    }
    if (city.trim().length < 2) {
      setError('Please enter your city (e.g. Miami, Austin, Houston).');
      return;
    }
    if (phone.replace(/\D/g, '').length < 10) {
      setError('Please enter a valid 10-digit US phone number.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) {
      setError('Please enter a valid email address so we can send your Zoom link.');
      return;
    }
    setError('');
    // Ensure selected slot isn't in the past if Today is chosen
    if (isSlotPast(selectedDay, selectedSlot)) {
      const open = SLOT_HOURS.find((s) => !isSlotPast(selectedDay, s));
      if (open) setSelectedSlotLabel(open.label);
    }
    setStep(2);
  };

  const handleBook = async (e) => {
    e.preventDefault();
    if (!selectedDay || !selectedSlot) {
      setError('Please choose a day and time for your 20-min Zoom call.');
      return;
    }
    if (!consent) {
      setError('Please confirm permission so we can send your Zoom invite.');
      return;
    }
    setError('');
    setSaving(true);

    const citySummary = stateCode === 'US' ? city.trim() : `${city.trim()}, ${stateCode}`;
    const slotText = `${selectedDay.fullLabel} · ${selectedSlot.label} ${tz}`;
    const tipoLead = `US Zoom 20m · ${citySummary}`.slice(0, 80);
    const adicionalLead = [
      `Company / Industry: ${company.trim()}`,
      `Location: ${citySummary} (${selectedState.label})`,
      `Booked 20-Min Zoom: ${slotText}`,
      notes.trim() ? `Goal: ${notes.trim()}` : null,
    ].filter(Boolean).join('\n');

    try {
      await guardarLead({
        tipo: tipoLead,
        nombre: name.trim(),
        telefono: phone.trim(),
        correo: email.trim(),
        adicional: adicionalLead,
        acepta: true,
        novedades: false,
      });
    } catch (err) {
      // Never block the prospect's booking confirmation if the RPC is momentarily unreachable
      console.warn('Could not persist US lead:', err.message);
    }

    const firstName = name.trim().split(/\s+/)[0];
    const waText = `Hi Web Bonding! I just booked my free 20-min Zoom demo.\n\n👤 Name: ${name.trim()}\n🏢 Business: ${company.trim()}\n📍 City: ${citySummary}\n🗓️ Zoom Slot: ${slotText}\n📧 Email: ${email.trim()}`
      + (notes.trim() ? `\n💡 Goal: ${notes.trim()}` : '');
    const { startStr, endStr } = formatUtcStamp(selectedDay, selectedSlot.h, selectedSlot.m, tz);
    const gcalUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(`Web Bonding · 20-Min Custom App Demo (${company.trim()})`)}&dates=${startStr}/${endStr}&details=${encodeURIComponent('Your 20-minute live Zoom walkthrough with Web Bonding. Zoom link will arrive by email before the call.')}&location=${encodeURIComponent('Zoom Video Call')}`;

    setBooked({
      firstName,
      fullName: name.trim(),
      company: company.trim(),
      citySummary,
      stateLabel: selectedState.label,
      email: email.trim(),
      slotText,
      dayObj: selectedDay,
      slot: selectedSlot,
      tz,
      waUrl: `https://wa.me/${WA_PHONE}?text=${encodeURIComponent(waText)}`,
      gcalUrl,
    });
    setSaving(false);
    setStep(3);
  };

  if (step === 3 && booked) {
    return (
      <div className="us-card" id="book-zoom">
        <div className="us-card__bar"><span style={{ width: '100%' }} /></div>
        <div className="us-thanks" role="status">
          <span className="us-thanks__ico"><FiCheck aria-hidden="true" /></span>
          <h2 className="us-thanks__t">You&apos;re booked, {booked.firstName}!</h2>
          <p className="us-thanks__p">
            We&apos;ve reserved your 20-minute Zoom walkthrough and will send your private meeting link to{' '}
            <strong>{booked.email}</strong>.
          </p>

          <div className="us-ticket">
            <div className="us-ticket__row">
              <span>Zoom Slot</span>
              <strong>{booked.slotText} (20 min)</strong>
            </div>
            <div className="us-ticket__row">
              <span>Company</span>
              <strong>{booked.company}</strong>
            </div>
            <div className="us-ticket__row">
              <span>Location</span>
              <strong>{booked.citySummary}</strong>
            </div>
          </div>

          <div className="us-thanks__actions">
            <a className="us-btn-wa" href={booked.waUrl} target="_blank" rel="noopener noreferrer">
              <SiWhatsapp aria-hidden="true" /> Confirm Instantly on WhatsApp
            </a>
            <div className="us-cal-row">
              <a className="us-btn-cal" href={booked.gcalUrl} target="_blank" rel="noopener noreferrer">
                <FiCalendar aria-hidden="true" /> Google Calendar
              </a>
              <button
                type="button"
                className="us-btn-cal"
                onClick={() => downloadIcs({
                  dayObj: booked.dayObj,
                  slot: booked.slot,
                  tz: booked.tz,
                  name: booked.fullName,
                  company: booked.company,
                })}
              >
                <FiDownload aria-hidden="true" /> Apple / .ics
              </button>
            </div>
          </div>

          <button
            type="button"
            className="us-reset"
            onClick={() => {
              setBooked(null);
              setStep(1);
              setError('');
            }}
          >
            Book a different time
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="us-card" id="book-zoom">
      <div className="us-card__bar"><span style={{ width: step === 1 ? '50%' : '100%' }} /></div>
      <div className="us-card__head">
        <span className="us-card__step">Step {step} of 2</span>
        <span className="us-card__badge"><FiVideo aria-hidden="true" /> Free 20-Min Zoom</span>
      </div>

      {step === 1 ? (
        <>
          <h2 className="us-card__title">Book your quick custom app demo</h2>
          <p className="us-card__sub">Tell us about your business and pick a 20-minute Zoom slot on the next screen.</p>

          <form className="us-form" onSubmit={handleNext} noValidate>
            <div className="us-row2">
              <div className="us-field">
                <label htmlFor="us-name">Full Name</label>
                <input
                  id="us-name"
                  className="us-input"
                  type="text"
                  autoComplete="name"
                  placeholder="Mike Carter"
                  value={name}
                  onChange={(e) => { setName(e.target.value); if (error) setError(''); }}
                />
              </div>
              <div className="us-field">
                <label htmlFor="us-company">Company / Industry</label>
                <input
                  id="us-company"
                  className="us-input"
                  type="text"
                  autoComplete="organization"
                  placeholder="Carter Services · HVAC"
                  value={company}
                  onChange={(e) => { setCompany(e.target.value); if (error) setError(''); }}
                />
              </div>
            </div>

            <div className="us-field">
              <label>Location (FL / TX / Nationwide)</label>
              <div className="us-states" role="group" aria-label="State">
                {STATES.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    className={`us-state-btn ${stateCode === st.id ? 'is-on' : ''}`}
                    onClick={() => handleStatePick(st)}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
              <input
                id="us-city"
                className="us-input"
                type="text"
                autoComplete="address-level2"
                placeholder={selectedState.placeholder}
                value={city}
                onChange={(e) => { setCity(e.target.value); if (error) setError(''); }}
              />
            </div>

            <div className="us-row2">
              <div className="us-field">
                <label htmlFor="us-phone">Phone (SMS / WhatsApp)</label>
                <input
                  id="us-phone"
                  className="us-input"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="(305) 555-0194"
                  value={phone}
                  onChange={(e) => { setPhone(e.target.value); if (error) setError(''); }}
                />
              </div>
              <div className="us-field">
                <label htmlFor="us-email">Work Email</label>
                <input
                  id="us-email"
                  className="us-input"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  placeholder="mike@company.com"
                  value={email}
                  onChange={(e) => { setEmail(e.target.value); if (error) setError(''); }}
                />
              </div>
            </div>

            {error && <div className="us-err" role="alert">{error}</div>}

            <button type="submit" className="us-submit">
              Pick Your 20-Min Zoom Time <FiArrowRight aria-hidden="true" />
            </button>
            <p className="us-micro">No obligation · Live walkthrough with our engineering leads</p>
          </form>
        </>
      ) : (
        <>
          <h2 className="us-card__title">Choose your 20-min Zoom time</h2>
          <p className="us-card__sub">Pick the day and time that works best. We&apos;ll send your Zoom link right away.</p>

          <form className="us-form" onSubmit={handleBook} noValidate>
            <div className="us-summary-chip">
              <span><strong>{name.trim()}</strong> · {company.trim()} · {city.trim()}</span>
              <button type="button" onClick={() => { setStep(1); setError(''); }}>
                <FiArrowLeft aria-hidden="true" /> Edit
              </button>
            </div>

            <div className="us-tz-row">
              <span className="us-tz-lbl"><FiCalendar aria-hidden="true" /> Select a Day</span>
              <div className="us-tz-pills" role="group" aria-label="Time zone">
                {Object.keys(TIMEZONES).map((key) => (
                  <button
                    key={key}
                    type="button"
                    className={`us-tz-btn ${tz === key ? 'is-on' : ''}`}
                    onClick={() => setTz(key)}
                  >
                    {TIMEZONES[key].label}
                  </button>
                ))}
              </div>
            </div>

            <div className="us-days" role="group" aria-label="Available days">
              {days.map((d) => (
                <button
                  key={d.iso}
                  type="button"
                  className={`us-day-btn ${selectedDayIso === d.iso ? 'is-on' : ''}`}
                  onClick={() => {
                    setSelectedDayIso(d.iso);
                    if (isSlotPast(d, selectedSlot)) {
                      const open = SLOT_HOURS.find((s) => !isSlotPast(d, s));
                      if (open) setSelectedSlotLabel(open.label);
                    }
                  }}
                >
                  <small>{d.weekday}</small>
                  <b>{d.day}</b>
                  <span>{d.monthName}</span>
                </button>
              ))}
            </div>

            <div className="us-field">
              <label><FiClock aria-hidden="true" style={{ verticalAlign: '-2px', marginRight: 5 }} /> Available Times ({tz})</label>
              <div className="us-slots" role="group" aria-label="Available time slots">
                {SLOT_HOURS.map((slot) => {
                  const disabled = isSlotPast(selectedDay, slot);
                  return (
                    <button
                      key={slot.label}
                      type="button"
                      disabled={disabled}
                      className={`us-slot-btn ${selectedSlotLabel === slot.label && !disabled ? 'is-on' : ''}`}
                      onClick={() => setSelectedSlotLabel(slot.label)}
                    >
                      {slot.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="us-field">
              <label htmlFor="us-notes">What do you want to automate first? <span style={{ fontWeight: 400, color: '#6B6B78' }}>(Optional)</span></label>
              <input
                id="us-notes"
                className="us-input"
                type="text"
                placeholder="Bookings, client app, automated payments, AI chat..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>

            <label className="us-consent">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => { setConsent(e.target.checked); if (error) setError(''); }}
              />
              <span>
                I agree to the <a href="/privacidad" target="_blank" rel="noopener noreferrer">Privacy Policy</a> and to receive my Zoom link by email or text.
              </span>
            </label>

            {error && <div className="us-err" role="alert">{error}</div>}

            <button type="submit" className="us-submit" disabled={saving}>
              {saving ? 'Booking your Zoom...' : `Book 20-Min Zoom · ${selectedDay.weekday} ${selectedDay.day}, ${selectedSlot.label} ${tz}`}
              {!saving && <FiArrowRight aria-hidden="true" />}
            </button>
          </form>
        </>
      )}
    </div>
  );
}

function LandingUsa() {
  const [activeAppId, setActiveAppId] = useState(US_APPS[0].id);
  const activeApp = US_APPS.find((a) => a.id === activeAppId) || US_APPS[0];

  useEffect(() => {
    initMetaPixel();
    const onCookies = (e) => { if (e.detail === 'aceptadas') initMetaPixel(); };
    window.addEventListener('wb:cookies', onCookies);
    return () => window.removeEventListener('wb:cookies', onCookies);
  }, []);

  return (
    <>
      <Helmet>
        <html lang="en-US" />
        <title>Build Your Custom App Without the $100K Price Tag | Web Bonding USA</title>
        <meta
          name="description"
          content="Custom iOS, Android, and AI-powered web apps built in weeks for US businesses in Florida, Texas, and nationwide. Book your free 20-minute Zoom demo."
        />
        <link rel="canonical" href="https://webbonding.net/usa" />
      </Helmet>

      <main className="us-page">
        <header className="us-top">
          <div className="us-wrap us-top__in">
            <a href="/usa" className="us-brand">
              <img src="/logoenblanco.png" alt="Web Bonding" />
              <span>Web Bonding</span>
              <span className="us-brand__tag">USA</span>
            </a>
            <div className="us-top__right">
              <a href="/crea-tu-app" className="us-top__lang">ES</a>
              <a href="#book-zoom" className="us-top__cta">
                Book 20-Min Zoom <FiArrowRight aria-hidden="true" />
              </a>
            </div>
          </div>
        </header>

        {/* 1 · Hero + Short Form / Direct 20-Min Zoom Picker */}
        <section className="us-hero">
          <div className="us-wrap us-hero__grid">
            <div>
              <span className="us-eyebrow">
                <span className="us-dot" aria-hidden="true" />
                For US Business Owners · FL · TX · Nationwide
              </span>
              <h1 className="us-hero__h1">
                Scale on <em>autopilot</em> without the $100K price tag.
              </h1>
              <p className="us-hero__lead">
                Your biggest bottleneck isn&apos;t getting more leads — it&apos;s manual operations breaking the moment you grow. We build tailored iOS, Android, and AI apps in weeks so your business sells, books, and gets paid 24/7.
              </p>

              <ul className="us-bullets">
                <li>
                  <span className="us-bullets__ico"><FiCheck aria-hidden="true" /></span>
                  <span><strong>Delivered in weeks, not 8 months</strong> — see interactive screens before we write code.</span>
                </li>
                <li>
                  <span className="us-bullets__ico"><FiCheck aria-hidden="true" /></span>
                  <span><strong>Smart nearshore engineering pricing</strong> — save 60%+ vs. traditional US dev shops.</span>
                </li>
                <li>
                  <span className="us-bullets__ico"><FiCheck aria-hidden="true" /></span>
                  <span><strong>100% custom code ownership</strong> — your brand, your database, zero lock-in.</span>
                </li>
              </ul>

              <div className="us-proof">
                <div className="us-proof__item">
                  <b>30+</b>
                  <span>Production apps &amp; systems shipped</span>
                </div>
                <div className="us-proof__item">
                  <b>4–8 wks</b>
                  <span>Average first production launch</span>
                </div>
                <div className="us-proof__item">
                  <b>100%</b>
                  <span>Custom code &amp; IP owned by you</span>
                </div>
              </div>

              <div className="us-hero__strip">
                <img className="us-hero__thumb" src="/img/apps/nobu-fit/01-rutinas-personalizadas.webp" alt="Nobu Fit app" />
                <img className="us-hero__thumb" src="/img/apps/riko/01-inicio.webp" alt="Riko app" />
                <img className="us-hero__thumb" src="/img/apps/farmacia-libertad/01-inicio.webp" alt="Farmacia app" />
                <div className="us-hero__strip-txt">
                  <strong>Real apps live on App Store &amp; Google Play</strong>
                  Delivery, fitness, retail POS, automated billing &amp; AI workflows.
                </div>
              </div>
            </div>

            <ZoomBookingForm />
          </div>
        </section>

        {/* 2 · Contrast: Old US Agency vs Web Bonding */}
        <section className="us-paper">
          <div className="us-wrap">
            <span className="us-sec-kicker">Why US Founders Switch</span>
            <h2 className="us-sec-h2">Custom software built like a partner, <em>not a $100K agency</em>.</h2>

            <div className="us-cmp-grid">
              <div className="us-cmp-box us-cmp-box--old">
                <span className="us-cmp-tag us-cmp-tag--coral">Traditional US Dev Agency</span>
                <div className="us-cmp-price us-cmp-price--old">$80,000 – $150,000</div>
                <ul className="us-cmp-list">
                  <li><span className="us-cmp-x"><FiX aria-hidden="true" /></span><span>6 to 10 months before your first real user sees anything</span></li>
                  <li><span className="us-cmp-x"><FiX aria-hidden="true" /></span><span>Layers of account managers instead of talking to real engineers</span></li>
                  <li><span className="us-cmp-x"><FiX aria-hidden="true" /></span><span>Rigid templates or endless hourly change-order bills</span></li>
                  <li><span className="us-cmp-x"><FiX aria-hidden="true" /></span><span>Manual WhatsApp, spreadsheets, and missed leads keep piling up</span></li>
                </ul>
              </div>

              <div className="us-cmp-box us-cmp-box--wb">
                <span className="us-cmp-tag us-cmp-tag--lime">Web Bonding Engineering</span>
                <div className="us-cmp-price us-cmp-price--wb">Fraction of the Cost</div>
                <ul className="us-cmp-list">
                  <li><span className="us-cmp-ok"><FiCheck aria-hidden="true" /></span><span>First working version shipped in weeks with weekly live demos</span></li>
                  <li><span className="us-cmp-ok"><FiCheck aria-hidden="true" /></span><span>Direct senior team working in US time zones (ET / CT)</span></li>
                  <li><span className="us-cmp-ok"><FiCheck aria-hidden="true" /></span><span>Native iOS, Android, web dashboards &amp; built-in AI automations</span></li>
                  <li><span className="us-cmp-ok"><FiCheck aria-hidden="true" /></span><span>Full source-code ownership + App Store &amp; Play Store publishing</span></li>
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* 3 · Real Production Apps */}
        <section className="us-dark" id="work">
          <div className="us-wrap">
            <span className="us-sec-kicker us-sec-kicker--lime">Real Production Software</span>
            <h2 className="us-sec-h2 us-sec-h2--light">See real apps we&apos;ve <em>already shipped</em>.</h2>

            <div className="us-tabs" role="tablist" aria-label="Portfolio apps">
              {US_APPS.map((app) => (
                <button
                  key={app.id}
                  type="button"
                  role="tab"
                  aria-selected={activeAppId === app.id}
                  className={`us-tab ${activeAppId === app.id ? 'is-on' : ''}`}
                  onClick={() => setActiveAppId(app.id)}
                >
                  {app.name}
                </button>
              ))}
            </div>

            <div className="us-showcase">
              <div>
                <span className="us-showcase__cat">{activeApp.cat}</span>
                <h3 className="us-showcase__name">{activeApp.name}</h3>
                <p className="us-showcase__desc">{activeApp.desc}</p>
                <div className="us-showcase__pills">
                  {activeApp.tags.map((t) => <span key={t}>{t}</span>)}
                </div>
              </div>
              <div className="us-shots">
                {activeApp.shots.map((src, idx) => (
                  <img
                    key={src}
                    className="us-shot"
                    src={src}
                    alt={`${activeApp.name} screen ${idx + 1}`}
                    loading="lazy"
                  />
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 4 · 3-Step Process + Final CTA */}
        <section className="us-paper">
          <div className="us-wrap">
            <span className="us-sec-kicker">How It Works</span>
            <h2 className="us-sec-h2">From idea to your own app in <em>3 clear steps</em>.</h2>

            <div className="us-steps">
              <div className="us-step-card">
                <b>01 · 20-MIN ZOOM</b>
                <h3>Map your bottleneck</h3>
                <p>We review how you sell, schedule, and collect payments today and show live apps similar to your business.</p>
              </div>
              <div className="us-step-card">
                <b>02 · PROTOTYPE &amp; QUOTE</b>
                <h3>Fixed scope, zero surprises</h3>
                <p>You get a clear timeline, transparent milestone pricing, and visual screens before development starts.</p>
              </div>
              <div className="us-step-card">
                <b>03 · LAUNCH IN WEEKS</b>
                <h3>iOS, Android &amp; AI live</h3>
                <p>We build, test, and publish your app under your brand so your operation runs on autopilot 24/7.</p>
              </div>
            </div>

            <div className="us-final-cta">
              <div>
                <h3>Ready to see what your app could look like?</h3>
                <p>Pick a free 20-minute Zoom slot — Florida (ET) or Texas (CT) hours available.</p>
              </div>
              <a href="#book-zoom">
                Book My 20-Min Zoom <FiArrowRight aria-hidden="true" />
              </a>
            </div>
          </div>
        </section>

        <footer className="us-footer">
          <div className="us-wrap">
            Web Bonding · Custom Mobile Apps, Web Platforms &amp; AI Automations ·{' '}
            <a href="mailto:webbonding21@gmail.com">webbonding21@gmail.com</a> ·{' '}
            <a href="/privacidad">Privacy Policy</a>
          </div>
        </footer>
      </main>
    </>
  );
}

export default LandingUsa;
