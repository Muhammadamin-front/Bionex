import { HONEYPOT_FIELD, NO_NAME, TURNSTILE_ACTION } from '@bionex/shared/constants';
import { caretAfterDigits, formatNationalAsTyped, formatUzPhone, nationalDigitsFromInput } from '@bionex/shared/phone';
import type { Utm } from '@bionex/shared/utm';
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { site } from '../../config/product';
import { ApiRequestError, newSubmissionId, submitLead } from '../../lib/api';
import { cn } from '../../lib/cn';
import { caughtByBotTrap, fromSocialApp } from '@bionex/shared/device';
import { adClickId, deviceFingerprint, deviceId, deviceModel, deviceSignals } from '../../lib/device';
import { earlyActions } from '../../lib/early';
import { trackInitiateCheckout, trackLead } from '../../lib/pixel';
import { loadTurnstile } from '../../lib/turnstile';
import { AntiMetalButton } from '../ui/AntiMetalButton';
import { AfterOrderQuestions } from '../../lib/concern';
import { usePageCopy } from '../../lib/copy';
import { OfferBanner, offerTapped, useOffer } from '../../lib/offer';
import { CheckIcon, PhoneIcon } from '../ui/Icons';

const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY ?? '';
/**
 * The «not a robot» check (Turnstile). `'1'` asks everyone (the partner site), `'web'` everyone but
 * the visitors inside the Instagram / Facebook app, where it often would not pass and people left
 * (vite.config.ts). The ads open there, so almost no customer is asked — while the plain browsers
 * the spam arrives from are (owner, 2026-10-31; the main site asked nobody from 2026-10-29).
 * A function, not a constant: the main page is prerendered at build, where there is no navigator.
 */
const humanCheck = () => {
  const mode = import.meta.env.VITE_HUMAN_CHECK;
  if (mode !== 'web') return mode !== '0';
  return !fromSocialApp(typeof navigator === 'undefined' ? null : navigator.userAgent);
};
/**
 * Inside the Instagram / Facebook app the main page does not ask, but it does measure (owner,
 * 2026-11-04): the check runs out of sight and its token, if it is ready by then, goes with the
 * order. Nothing is ever shown and nothing waits for it — the check is what cost orders there
 * on 2026-10-29 — and the server only notes a failure in the sheet's «Sabab».
 */
const silentCheck = () => import.meta.env.VITE_HUMAN_CHECK === 'web' && !humanCheck();
/** Validation schemas (Zod) are fetched with the form, not with the first paint. */
const loadSchemas = () => import('@bionex/shared/lead');

/**
 * Cloudflare offers no Uzbek, and never English to this audience: the customers are 40–60 and do
 * not read it (owner, 2026-10-31, after «Verify you are a human» was shown). Russian, always —
 * following the browser's language asked Cloudflare for English on every phone set to English,
 * which says nothing about what its owner reads. The Uzbek line above the widget says what it is.
 */
const TURNSTILE_LANGUAGE = 'ru';

/** Set once React has taken over the prerendered page (see `ready` in OrderForm). */
let pageTakenOver = false;

type Field = 'fullName' | 'phone';
type FieldErrors = Partial<Record<Field, string>>;

/** Marks that password managers and autofill honour: never put a saved value into a decoy field. */
const NO_AUTOFILL = { 'data-lpignore': 'true', 'data-1p-ignore': true, 'data-bwignore': 'true', 'data-form-type': 'other' } as const;

/**
 * Whether a number autofill put in must be confirmed with one tap before the order goes — the main
 * site's choice (sites/classic; owner, 2026-11-01). Instagram fills in the Meta account's number,
 * often years old and someone else's by now («I never left it»); the yellow hint alone was not read.
 */
export const ConfirmAutofillContext = createContext(false);

/**
 * Only the number is asked, no name (the workers.dev short A/B page, owner 2026-12-03). The order goes with
 * `NO_NAME` as its name; the operator asks the name on the call.
 */
export const PhoneOnlyContext = createContext(false);

/** The thank-you screen names only the number's last four digits, the rest hidden (owner, 2026-11-14): «•• ••• 45-67». */
function lastFour(phone: string): string {
  const d = phone.replace(/\D/g, '').slice(-4);
  return `•• ••• ${d.slice(0, 2)}-${d.slice(2)}`;
}

export interface OrderResult {
  message: string;
  /** Formatted for display: "+998 90 123 45 67". */
  phone: string;
  /** The order's id, for the thank-you screen's question (lib/concern.tsx). */
  submissionId?: string;
}

interface Verification {
  submissionId: string;
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const CHECK_FAILED = `Хавфсизлик текширувини ўтказиб бўлмади. Саҳифани янгилаб, қайта уриниб кўринг${
  site.phone ? ` ёки ${site.phone} рақамига қўнғироқ қилинг` : ''
}.`;

/**
 * `full`: the order section's form. `compact`: the hero form — same behaviour, fields side
 * by side on wider screens, so the working action sits in the first screen. `hero`: the main
 * site's form inside its first screen (sites/classic AdHero, 2026-11-14): as `compact`, but
 * denser — no heading, smaller labels, 56 px fields — so name, number and button fit a
 * 360×560 in-app browser. The partner site never uses it.
 *
 * `completed` is shared by both forms on the page: once either one succeeds, both show the
 * confirmation, so nobody is asked to order a second time.
 */
export function OrderForm({
  utm,
  variant = 'full',
  completed,
  onSuccess,
}: {
  utm: Utm;
  variant?: 'full' | 'compact' | 'hero';
  completed: OrderResult | null;
  onSuccess: (result: OrderResult) => void;
}) {
  const hero = variant === 'hero';
  const compact = variant === 'compact' || hero;
  const id = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const honeypotRef = useRef<HTMLInputElement>(null);
  const websiteRef = useRef<HTMLInputElement>(null);
  const successRef = useRef<HTMLHeadingElement>(null);
  const widgetBox = useRef<HTMLDivElement>(null);
  /** The wide check box needs 300 px; narrower forms get Cloudflare's square compact widget. */
  const compactRef = useRef(false);
  const submittedHere = useRef(false);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState(''); // national part, formatted "90 123 45 67"
  /** Where the caret must go after the next render of the phone field (see onPhoneChange). */
  const pendingCaret = useRef<number | null>(null);
  const [caretTick, setCaretTick] = useState(0);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [waitingForCheck, setWaitingForCheck] = useState(false);
  /** The «not a robot» widget is asking the visitor to do something, so it needs an Uzbek line. */
  const [challenging, setChallenging] = useState(false);
  const offer = useOffer();
  /** The main site's own wording (lib/copy.tsx); null elsewhere, which keeps every original text. */
  const copy = usePageCopy();
  /** The number arrived all at once (autofill, often an old one): ask the visitor to check it. */
  const [phoneAutofilled, setPhoneAutofilled] = useState(false);
  const confirmAutofill = useContext(ConfirmAutofillContext);
  const phoneOnly = useContext(PhoneOnlyContext);
  /** «Is this number in use?» is on screen in place of the submit button. */
  const [askingNumber, setAskingNumber] = useState(false);
  /** A ref, not state: the submit that follows «yes» runs in the same tick, before a re-render. */
  const numberConfirmed = useRef(false);
  const numberCheckRef = useRef<HTMLDivElement>(null);
  /** The built page shows the form before its script runs (prerender). Its fields are read-only until React
   *  has taken the page over, but scripts/early.js (inlined into the main page) lifts that at once and records
   *  the typing, so they take typing as soon as they are drawn (2026-11-06: on slow 3G the script came 6–15 s
   *  after the page); should early.js not run, the form simply waits as before. The button stays a plain one
   *  (not `disabled`: that fades it) so «send» cannot reload the page; early.js remembers the press. A form
   *  opened later (the pop-up) is ready at once. */
  const [ready, setReady] = useState(() => pageTakenOver);
  /** «Send» was pressed before the page was taken over: sent as soon as it is. */
  const [sendWhenReady, setSendWhenReady] = useState(false);
  useEffect(() => {
    const wasTakenOver = pageTakenOver;
    pageTakenOver = true;
    setReady(true);
    if (wasTakenOver) return;
    // Typed before React took the page over: the text is on screen (React leaves it there), not yet in state.
    const early = earlyActions();
    const nameEl = nameRef.current;
    const phoneEl = phoneRef.current;
    if (nameEl?.value) setFullName(nameEl.value);
    if (phoneEl?.value) {
      setPhone(formatNationalAsTyped(nationalDigitsFromInput(phoneEl.value).digits));
      if (early?.autofill.includes(phoneEl)) setPhoneAutofilled(true);
    }
    if (nameEl?.value || phoneEl?.value) trackInitiateCheckout();
    formRef.current?.querySelector('[data-wait]')?.removeAttribute('data-wait');
    if (early && early.submit && early.submit === formRef.current) setSendWhenReady(true);
    if (early) early.ready = true;
  }, []);
  useEffect(() => {
    if (!ready || !sendWhenReady) return;
    setSendWhenReady(false);
    const form = formRef.current;
    if (form?.requestSubmit) form.requestSubmit();
    else form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); // iOS < 16
  }, [ready, sendWhenReady]);

  const verification = useRef<Verification | null>(null);
  const turnstileToken = useRef<string | null>(null);
  /** Why the silent check has no token, for the sheet's «Sabab». */
  const silentOutcome = useRef<'interactive' | 'error' | undefined>(undefined);
  const widgetId = useRef<string | null>(null);
  const tokenWaiters = useRef<Array<(token: string | null) => void>>([]);
  const preparing = useRef<Promise<void> | null>(null);
  /** Payload of the last request that got no answer (network error) — safe to retry with the same token. */
  const unansweredPayload = useRef<string | null>(null);
  /** Bumped by every refresh, so a slower, older refresh can never overwrite a newer one. */
  const generation = useRef(0);

  const resolveWaiters = (token: string | null) => {
    for (const resolve of tokenWaiters.current.splice(0)) resolve(token);
  };

  const renderWidget = useCallback(async (submissionId: string, gen: number) => {
    const silent = silentCheck();
    if (!humanCheck() && !silent) return;
    const turnstile = await loadTurnstile();
    if (!widgetBox.current || gen !== generation.current) return;
    if (widgetId.current) turnstile.remove(widgetId.current);
    turnstileToken.current = null;
    // Off-screen, like the decoys: whatever the widget wants to show, nobody can see it.
    if (silent) widgetBox.current.classList.add('hp-field');
    widgetId.current = turnstile.render(widgetBox.current, {
      sitekey: SITE_KEY,
      action: TURNSTILE_ACTION,
      cData: submissionId, // the server checks the token was issued for this exact form
      // Shown only when Cloudflare actually wants a check. Almost nobody is asked, and the
      // widget took up the width of the form between the phone field and the order button:
      // on a phone that is the last thing seen before pressing it, and it reads like one more
      // hoop. Hidden, an order is two fields; a visitor who does get a check still sees it.
      appearance: 'interaction-only',
      // 'flexible' is at least 300 px wide and would push narrow phones into zoom-out.
      size: compactRef.current ? 'compact' : 'flexible',
      language: TURNSTILE_LANGUAGE,
      'refresh-expired': 'auto',
      // The widget's own words are Russian at best, so the Uzbek line is shown exactly while it
      // is asking for something.
      'before-interactive-callback': () => {
        if (!silent) return setChallenging(true);
        // It wants a person to act: no asking in the app, so no token, and the reason goes with the order.
        silentOutcome.current = 'interactive';
        if (widgetId.current) turnstile.remove(widgetId.current);
        widgetId.current = null;
      },
      'after-interactive-callback': () => setChallenging(false),
      callback: (token) => {
        turnstileToken.current = token;
        setChallenging(false);
        resolveWaiters(token);
      },
      'expired-callback': () => {
        turnstileToken.current = null;
      },
      'error-callback': () => {
        if (silent) silentOutcome.current = 'error';
        turnstileToken.current = null;
        resolveWaiters(null);
      },
    });
  }, []);

  /** Start a new order attempt: a fresh id, and a new Turnstile widget bound to it. */
  const refreshVerification = useCallback(async () => {
    const gen = ++generation.current;
    turnstileToken.current = null;
    silentOutcome.current = undefined;
    const submissionId = newSubmissionId();
    verification.current = { submissionId };
    // The silent check holds nothing up, not even a slow or blocked Turnstile script.
    if (silentCheck()) void renderWidget(submissionId, gen).catch(() => undefined);
    else await renderWidget(submissionId, gen);
  }, [renderWidget]);

  const prepare = useCallback(() => {
    preparing.current ??= Promise.all([refreshVerification(), loadSchemas()])
      .then(() => undefined)
      .catch(() => {
        preparing.current = null; // try again on submit
      });
    return preparing.current;
  }, [refreshVerification]);

  // Start loading Turnstile + validation when the form is ~1 screen away.
  useEffect(() => {
    const el = formRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      void prepare();
      return;
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          void prepare();
          io.disconnect();
        }
      },
      { rootMargin: '800px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [prepare]);

  useEffect(
    () => () => {
      generation.current++;
      if (widgetId.current) window.turnstile?.remove(widgetId.current);
      widgetId.current = null;
      preparing.current = null;
    },
    [],
  );

  // The other form succeeded (or this one did): release the security widget.
  useEffect(() => {
    if (!completed) return;
    if (widgetId.current) window.turnstile?.remove(widgetId.current);
    widgetId.current = null;
    if (submittedHere.current) successRef.current?.focus();
  }, [completed]);

  async function validateField(field: Field, value: string): Promise<string | undefined> {
    const { fullNameSchema, phoneSchema } = await loadSchemas();
    const schema = field === 'fullName' ? fullNameSchema : phoneSchema;
    const r = schema.safeParse(field === 'phone' ? (value ? `+998${value.replace(/\D/g, '')}` : '') : value);
    return r.success ? undefined : r.error.issues[0]?.message;
  }

  async function onBlur(field: Field) {
    const value = field === 'fullName' ? fullName : phone;
    if (!value.trim()) return; // do not shout at someone just tabbing through
    const message = await validateField(field, value);
    setErrors((e) => ({ ...e, [field]: message }));
  }

  /**
   * Reformats as "90 123 45 67" while keeping the caret where the person is typing:
   * correcting a digit in the middle must not throw the caret to the end (which silently
   * produces a wrong number). Deleting a space deletes the digit before it.
   */
  function onPhoneChange(e: ChangeEvent<HTMLInputElement>) {
    const raw = e.target.value;
    const caret = e.target.selectionStart ?? raw.length;
    let digitsBefore = raw.slice(0, caret).replace(/\D/g, '').length;
    let { digits, dropped } = nationalDigitsFromInput(raw);

    const prevDigits = phone.replace(/\D/g, '');
    if (digits === prevDigits && raw.length < phone.length && digitsBefore > 0) {
      // Backspace hit a space: remove the digit in front of it instead.
      digits = digits.slice(0, digitsBefore - 1) + digits.slice(digitsBefore);
      digitsBefore -= 1;
    }
    digitsBefore = Math.max(0, Math.min(digits.length, digitsBefore - dropped));

    // Typed or pasted by the person: fine. Several digits at once by anything else is autofill —
    // Instagram's (from the Meta account) or the keyboard's — and often a number no longer in use.
    const inputType = (e.nativeEvent as InputEvent).inputType;
    if (inputType === 'insertText' || inputType === 'deleteContentBackward' || inputType === 'insertFromPaste') setPhoneAutofilled(false);
    else if (digits.length - prevDigits.length >= 5) {
      setPhoneAutofilled(true);
      numberConfirmed.current = false;
    }

    const formatted = formatNationalAsTyped(digits);
    setPhone(formatted);
    if (errors.phone) setErrors((x) => ({ ...x, phone: undefined }));
    pendingCaret.current = caretAfterDigits(formatted, digitsBefore);
    setCaretTick((t) => t + 1); // re-render even when the text did not change
    // The number is complete: bring the order button up above the open keyboard. Older customers
    // often do not know how to close the keyboard, and the button sat hidden under it.
    if (digits.length === 9 && prevDigits.length < 9) requestAnimationFrame(() => window.setTimeout(showSubmitButton, 150));
  }

  /** «Yes, this number works»: send the order now. */
  function confirmNumber() {
    numberConfirmed.current = true;
    setAskingNumber(false);
    const form = formRef.current;
    if (form?.requestSubmit) form.requestSubmit();
    else form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); // iOS < 16
  }

  /** «No, another number»: an empty field, the keyboard up. */
  function retypeNumber() {
    setAskingNumber(false);
    setPhoneAutofilled(false);
    setPhone('');
    phoneRef.current?.focus();
  }

  useEffect(() => {
    if (askingNumber) numberCheckRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [askingNumber]);

  /** Scrolls just enough for the submit button to sit above the keyboard (the visual viewport). */
  function showSubmitButton() {
    const button = formRef.current?.querySelector<HTMLElement>('button[type=submit]');
    if (!button) return;
    const vv = window.visualViewport;
    const visibleBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
    const below = button.getBoundingClientRect().bottom + 16 - visibleBottom;
    if (below > 0) window.scrollBy({ top: below, behavior: 'smooth' });
  }

  // Which widget size to ask for, if a visitor is ever shown one. Measured on the form, not
  // on the mount point: that one is hidden while empty, so it would always measure as narrow.
  useLayoutEffect(() => {
    compactRef.current = (formRef.current?.clientWidth ?? 400) < 300;
  }, []);

  // Runs synchronously right after React writes the new value, before the next keystroke
  // can arrive, so fast typing or a held key never lands at the wrong position.
  useLayoutEffect(() => {
    const el = phoneRef.current;
    const pos = pendingCaret.current;
    pendingCaret.current = null;
    if (el && pos !== null && document.activeElement === el) el.setSelectionRange(pos, pos);
  }, [caretTick]);

  function waitForTurnstile(timeoutMs: number): Promise<string | null> {
    if (turnstileToken.current) return Promise.resolve(turnstileToken.current);
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => resolve(null), timeoutMs);
      tokenWaiters.current.push((t) => {
        window.clearTimeout(timer);
        resolve(t);
      });
    });
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return; // no double submits
    setFormError(null);

    const [nameError, phoneError] = await Promise.all([
      phoneOnly ? Promise.resolve(undefined) : validateField('fullName', fullName),
      validateField('phone', phone),
    ]);
    if (nameError || phoneError) {
      setErrors({ fullName: nameError, phone: phoneError });
      (nameError ? nameRef : phoneRef).current?.focus();
      return;
    }
    if (confirmAutofill && phoneAutofilled && !numberConfirmed.current) {
      phoneRef.current?.blur(); // the keyboard would cover the question
      setAskingNumber(true);
      return;
    }

    setBusy(true);
    const payloadKey = `${fullName.trim()}|${phone}`;
    try {
      // A previous attempt got no answer and the details changed → it must be a new submission.
      if (unansweredPayload.current && unansweredPayload.current !== payloadKey) {
        unansweredPayload.current = null;
        void refreshVerification().catch(() => undefined);
      }
      // Never let the security check hold an order hostage: the Turnstile script may be slow or
      // blocked (in-app browsers, VPNs, old phones). Wait a little, then send the order anyway —
      // the server accepts it marked "⚠️ check" instead of losing the customer.
      await Promise.race([prepare(), delay(6_000)]);
      // The id is set synchronously, even if the widget itself never loads.
      if (!verification.current) void refreshVerification().catch(() => undefined);

      const asksCheck = humanCheck();
      setWaitingForCheck(asksCheck && !turnstileToken.current);
      const token = asksCheck ? await waitForTurnstile(8_000) : turnstileToken.current;
      setWaitingForCheck(false);

      const fullPhone = `+998${phone.replace(/\D/g, '')}`;
      const { submissionId } = verification.current!;
      const [fingerprint, model, signals] = await Promise.all([deviceFingerprint(), deviceModel(), deviceSignals()]);
      const response = await submitLead({
        fullName: phoneOnly ? NO_NAME : fullName,
        phone: fullPhone,
        submissionId,
        deviceId: deviceId(),
        clickId: adClickId(),
        fingerprint,
        deviceModel: model,
        signals: { ...signals, autofill: phoneAutofilled || undefined, check: silentOutcome.current },
        turnstileToken: token ?? undefined,
        offerTap: offer && offerTapped() ? offer.percent : undefined,
        // The workers.dev test page (MAIN_PAGE=plain): the Worker applies the partner site's rules to it.
        rules: import.meta.env.VITE_ORDER_RULES === 'partner' ? ('partner' as const) : undefined,
        // Either decoy filled is the same trap.
        [HONEYPOT_FIELD]: `${honeypotRef.current?.value ?? ''}${websiteRef.current?.value ?? ''}`.slice(0, 500),
        utm,
      });
      unansweredPayload.current = null;
      // The main site reports no Lead from here: the Worker does, once an operator has rung
      // the customer. Only the partner site sends one at once (see trackLead).
      // A bot trap (a filled decoy, a made-up click, an untouched touch screen) sends no Lead:
      // the server withholds its own for the same reasons (registry.ts TRAP_FLAGS).
      const trapped = Boolean(`${honeypotRef.current?.value ?? ''}${websiteRef.current?.value ?? ''}`.trim()) || caughtByBotTrap(signals);
      if (response.status === 'accepted' && !trapped) trackLead(submissionId);
      submittedHere.current = true;
      setBusy(false);
      // The heading already says the order was received; for a new order the body only
      // adds what happens next. A repeat keeps the server's "already received" wording.
      const message = response.status === 'accepted' ? 'Раҳмат! Мутахассисларимиз тез орада сизга қўнғироқ қилади.' : response.message;
      onSuccess({ message, phone: formatUzPhone(fullPhone), ...(response.status === 'accepted' ? { submissionId } : {}) });
    } catch (err) {
      setWaitingForCheck(false);
      setBusy(false);
      if (err instanceof ApiRequestError && err.code === 'network') {
        // The request may or may not have arrived. Keep the same tokens: if it did
        // arrive, the server answers a retry with the original result (idempotent).
        unansweredPayload.current = payloadKey;
        setFormError(err.message);
        return;
      }
      const apiErr = err instanceof ApiRequestError ? err : null;
      if (apiErr?.fields) {
        setErrors({ fullName: apiErr.fields.fullName, phone: apiErr.fields.phone });
        (apiErr.fields.fullName ? nameRef : phoneRef).current?.focus();
      }
      // Anything that is not one of our API answers (e.g. the security script was blocked).
      setFormError(apiErr ? (apiErr.fields ? null : apiErr.message) : CHECK_FAILED);
      // The server answered "no": start the next attempt with fresh, unused tokens.
      unansweredPayload.current = null;
      void refreshVerification().catch(() => {
        preparing.current = null;
      });
    }
  }

  const callButton = site.phone && site.phoneHref && (
    <a
      href={site.phoneHref}
      className="flex min-h-14 w-full items-center justify-center gap-3 rounded-2xl border-2 border-forest/25 px-4 py-2 font-display text-[1.05rem] font-bold text-forest transition-colors hover:border-forest/50 hover:bg-paper"
    >
      <PhoneIcon className="h-5 w-5 flex-none" />
      <span>
        Қўнғироқ қилиш: <span className="tabular-nums">{site.phone}</span>
      </span>
    </a>
  );
  /**
   * The number right under the submit button, seen with the form (owner, 2026-11-22: «telefon raqamni
   * ko'rinadigan joyga chiqargin»): before, it sat below the payment line and the promises, under the fold
   * in the arrival dialog. One tap rings; the number itself is in the text, not only behind an icon.
   */
  const callUnderButton = site.phone && site.phoneHref && (
    <div data-part="call" className="sm:col-span-2">
      <a
        href={site.phoneHref}
        className="flex min-h-12 w-full flex-wrap items-center justify-center gap-x-2 gap-y-0.5 rounded-2xl border-2 border-forest/25 bg-paper px-3 py-2 text-center font-display text-[1.02rem] font-bold text-forest transition-colors hover:border-forest/50"
      >
        <PhoneIcon className="h-5 w-5 flex-none" />
        <span className="font-semibold text-ink-2">Ёки қўнғироқ қилинг:</span>
        <span className="whitespace-nowrap tabular-nums">{site.phone}</span>
      </a>
    </div>
  );

  if (completed) {
    return (
      <div className="pop-in rounded-3xl bg-card p-6 text-center text-ink shadow-[0_30px_60px_-30px_rgba(0,0,0,0.55)] sm:p-10">
        <svg viewBox="0 0 52 52" className="mx-auto h-16 w-16" aria-hidden="true">
          <circle cx="26" cy="26" r="25" fill="var(--color-accent)" />
          <path className="check-draw" d="M15 27l7 7 15-16" fill="none" stroke="var(--color-ink)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <h3 ref={successRef} tabIndex={-1} className="mt-5 text-2xl font-bold tracking-tight outline-none">
          Сўровингиз қабул қилинди
        </h3>
        <p className="mx-auto mt-2 max-w-sm text-lg text-ink-2" role="status">
          {copy ? (completed.submissionId ? copy.thanks.accepted : copy.thanks.duplicate) : completed.message}
        </p>
        <p className="mt-4 text-lg text-ink-2">
          Қўнғироқ қилинадиган рақам: <span className="whitespace-nowrap font-bold text-ink tabular-nums">{lastFour(completed.phone)}</span>
        </p>
        <ol className="mx-auto mt-6 max-w-sm space-y-3 border-t border-line pt-5 text-left">
          {[
            copy?.thanks.firstStep ?? 'Телефонингизни ёнингизда сақланг: мутахассисларимиз 15 дақиқа ичида қўнғироқ қилади.',
            'Мутахассисларимиз саволларингизга жавоб беради ва бепул маслаҳат беради.',
            'Маҳсулотни олишга қарор қилсангиз, 1–3 кунда етказилади. Тўловни олганингизда қиласиз.',
          ].map((t, i) => (
            <li key={t} className="flex gap-3 text-[1.02rem] leading-snug">
              <span className="grid h-7 w-7 flex-none place-items-center rounded-full bg-forest font-display text-base font-extrabold text-accent" aria-hidden="true">
                {i + 1}
              </span>
              {t}
            </li>
          ))}
        </ol>
        {/* Only in the form the order was sent from: the other one shows the same confirmation. */}
        {submittedHere.current && <AfterOrderQuestions submissionId={completed.submissionId} />}
        {callButton && <div className="mx-auto mt-6 max-w-sm">{callButton}</div>}
      </div>
    );
  }

  const errorId = (f: Field) => `${id}-${f}-error`;

  // No autofill: customers keep the phone for years but change SIM cards, and the browser
  // would offer the old number (and the old name it was saved with). The field names are
  // neutral too, because Chrome guesses from "name"/"phone" even with autocomplete off.
  return (
    <form
      ref={formRef}
      autoComplete="off"
      noValidate
      onSubmit={onSubmit}
      onFocus={() => {
        trackInitiateCheckout();
        void prepare();
      }}
      className={cn(
        'relative min-w-0 rounded-3xl bg-card text-ink shadow-[0_30px_60px_-30px_rgba(0,0,0,0.55)]',
        hero ? 'p-4 sm:p-6' : compact ? 'p-5 sm:p-6' : 'p-5 sm:p-8',
      )}
      aria-describedby={`${id}-privacy`}
    >
      <OfferBanner className="mb-4" />
      {compact && !hero && (
        <p className="mb-4 font-display text-xl font-extrabold leading-snug">
          Рақамингизни қолдиринг.{' '}
          <span className="text-brand">{offer ? 'Мутахассисларимиз чегирмали нархни айтади.' : 'Консультация бепул.'}</span>
        </p>
      )}
      <div className={cn(hero ? 'grid grid-cols-1 gap-3 sm:gap-4' : compact ? 'grid grid-cols-1 gap-4' : 'space-y-5', compact && !phoneOnly && 'sm:grid-cols-2')}>
        {!phoneOnly && (
        <div className="min-w-0">
          <label htmlFor={`${id}-name`} className={cn('block font-display font-bold', hero ? 'mb-1 text-base' : 'mb-2 text-lg')}>
            Исмингиз
          </label>
          <input
            ref={nameRef}
            id={`${id}-name`}
            name="zn-customer"
            type="text"
            autoComplete="off"
            autoCapitalize="words"
            enterKeyHint="next"
            maxLength={80}
            required
            readOnly={!ready}
            value={fullName}
            onChange={(e) => {
              setFullName(e.target.value);
              if (errors.fullName) setErrors((x) => ({ ...x, fullName: undefined }));
            }}
            onBlur={() => void onBlur('fullName')}
            aria-invalid={Boolean(errors.fullName)}
            aria-describedby={errors.fullName ? errorId('fullName') : undefined}
            className={cn(
              hero ? 'h-14' : 'h-16',
              'block w-full min-w-0 rounded-2xl border-2 bg-paper px-4 text-xl outline-none transition-[border-color,background-color,box-shadow] focus:border-brand focus:bg-card focus:shadow-[0_0_0_4px_rgba(23,120,74,0.2)]',
              errors.fullName ? 'border-danger' : 'border-line',
            )}
          />
          {errors.fullName && (
            <p id={errorId('fullName')} className="mt-2 text-base font-semibold text-danger">
              {errors.fullName}
            </p>
          )}
        </div>
        )}

        <div className="min-w-0">
          <label htmlFor={`${id}-phone`} className={cn('block font-display font-bold', hero ? 'mb-1 text-base' : 'mb-2 text-lg')}>
            Телефон рақамингиз
          </label>
          <div
            className={cn(
              hero ? 'h-14' : 'h-16',
              'flex min-w-0 items-center rounded-2xl border-2 bg-paper transition-[border-color,background-color,box-shadow] focus-within:border-brand focus-within:bg-card focus-within:shadow-[0_0_0_4px_rgba(23,120,74,0.2)]',
              errors.phone ? 'border-danger' : phoneAutofilled ? 'border-accent-2 bg-accent/15' : 'border-line',
            )}
          >
            <span className="select-none border-r-2 border-line px-3.5 font-display text-xl font-bold tabular-nums text-ink-2" aria-hidden="true">
              +998
            </span>
            <input
              ref={phoneRef}
              id={`${id}-phone`}
              name="zn-number"
              // `text`, not `tel`: fewer autofills recognise it as a phone field; the keypad stays numeric.
              type="text"
              inputMode="tel"
              autoComplete="off"
              enterKeyHint="send"
              required
              readOnly={!ready}
              value={phone}
              onChange={onPhoneChange}
              onBlur={() => void onBlur('phone')}
              aria-invalid={Boolean(errors.phone)}
              aria-describedby={errors.phone ? errorId('phone') : `${id}-phone-hint`}
              className="h-full min-w-0 flex-1 rounded-r-2xl bg-transparent px-3.5 text-xl tabular-nums tracking-wide outline-none"
            />
          </div>
          {errors.phone ? (
            <p id={errorId('phone')} className="mt-2 text-base font-semibold text-danger">
              {errors.phone}
            </p>
          ) : phoneAutofilled && !askingNumber ? (
            <p id={`${id}-phone-hint`} role="status" className="mt-2 rounded-xl bg-accent/30 px-3 py-2 text-base font-bold text-ink">
              Рақам автоматик ёзилди. Шу рақам ҳозир ишлайдими? Текшириб, керак бўлса тузатинг.
            </p>
          ) : copy && phone.replace(/\D/g, '').length === 9 ? (
            // All 9 digits in: the number read back before it is sent (main site; many orders came with a wrong one).
            <p id={`${id}-phone-hint`} role="status" className={cn('text-base font-semibold text-ink', hero ? 'mt-1' : 'mt-2')}>
              {copy.numberCheck(`+998${phone.replace(/\D/g, '')}`)}
            </p>
          ) : (
            <p id={`${id}-phone-hint`} className={cn('text-base text-muted', hero ? 'mt-1' : 'mt-2')}>
              {/* One line in the narrow first-screen form. */}
              {hero ? 'Масалан: 90 123 45 67' : '9 та рақам. Масалан: 90 123 45 67'}
            </p>
          )}
        </div>

        {/* Honeypot: invisible to people and screen readers; bots tend to fill every field.
            The data-* marks tell password managers and autofill (LastPass, 1Password, Bitwarden,
            Dashlane) to leave the decoys alone: they sit off-screen, not display:none, and a
            person whose autofill filled one would be taken for a bot. */}
        <div className="hp-field" aria-hidden="true">
          <label htmlFor={`${id}-x7k2`}>Бу майдонни бўш қолдиринг</label>
          {/* A name that means nothing: autofill goes by the name, and has nothing to recognise here. */}
          <input ref={honeypotRef} id={`${id}-x7k2`} name="hp_x7k2" type="text" tabIndex={-1} autoComplete="off" {...NO_AUTOFILL} />
        </div>
        {/* A second decoy with the name form-filling scripts like most. */}
        <div className="hp-field" aria-hidden="true">
          <label htmlFor={`${id}-website`}>Сайтингиз манзили</label>
          <input ref={websiteRef} id={`${id}-website`} name="website" type="text" tabIndex={-1} autoComplete="off" {...NO_AUTOFILL} />
        </div>

        {/* Turnstile mounts here, and with appearance 'interaction-only' it usually stays empty
            and takes no height at all. No space is reserved for it: reserving 72–147 px of the
            form for something almost no visitor is shown cost more orders than the rare jump. */}
        {challenging && (
          <p className="text-center text-base font-semibold text-ink-2 sm:col-span-2">
            Сиз робот эмаслигингизни тасдиқлаш учун қуйидаги катакчани белгиланг 👇
          </p>
        )}
        <div ref={widgetBox} className="flex justify-center empty:hidden sm:col-span-2" />

        {formError && (
          <div role="alert" className="rounded-2xl bg-danger-bg px-4 py-3 text-base font-semibold text-danger sm:col-span-2">
            {formError}
          </div>
        )}

        {askingNumber && phoneAutofilled ? (
          <div
            ref={numberCheckRef}
            role="group"
            aria-labelledby={`${id}-number-check`}
            className="rounded-2xl border-2 border-accent-2 bg-accent/15 p-4 text-center sm:col-span-2"
          >
            <p id={`${id}-number-check`} className="text-lg font-bold text-ink">
              Мутахассисимиз шу рақамга қўнғироқ қилади:
            </p>
            <p className="my-2 whitespace-nowrap font-display text-[1.45rem] font-extrabold tabular-nums">+998 {phone}</p>
            <p className="mb-4 text-lg font-bold text-ink">Бу рақам ҳозир ишлайдими?</p>
            <AntiMetalButton type="button" onClick={confirmNumber} className="w-full">
              Ҳа, шу рақам ишлайди
            </AntiMetalButton>
            <button
              type="button"
              onClick={retypeNumber}
              className="mt-3 flex min-h-14 w-full items-center justify-center rounded-2xl border-2 border-forest/25 px-4 py-2 font-display text-[1.05rem] font-bold text-forest transition-colors hover:border-forest/50 hover:bg-paper"
            >
              Йўқ, бошқа рақам ёзаман
            </button>
          </div>
        ) : (
          <AntiMetalButton type={ready ? 'submit' : 'button'} busy={busy} disabled={busy} className="w-full sm:col-span-2">
            {busy ? (
              <>
                <svg className="spinner h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="3" strokeDasharray="42 100" strokeLinecap="round" />
                </svg>
                {waitingForCheck ? 'Текширилмоқда…' : 'Юборилмоқда…'}
              </>
            ) : offer ? (
              `−${offer.percent}% чегирма билан буюртма`
            ) : (
              (copy?.submit ?? 'Батафсил маълумот олиш')
            )}
          </AntiMetalButton>
        )}

        {callUnderButton}

        {/* data-part: a page may restyle or move these (sites/plakat); nothing reads them otherwise. */}
        <p data-part="under-button" className="text-center text-[1.02rem] font-semibold text-ink-2 sm:col-span-2">
          {copy?.underButton ?? 'Мутахассисларимиз 15 дақиқа ичида қўнғироқ қилиб, бепул маслаҳат беради.'}
        </p>

        <ul className={cn('grid gap-2 text-base font-semibold text-brand-2 sm:grid-cols-3', compact && 'hidden')}>
          {['Олдиндан тўлов йўқ', 'Бепул етказиб бериш', 'Маълумотлар сир сақланади'].map((t) => (
            <li key={t} className="flex items-center gap-2 sm:justify-center">
              <CheckIcon className="h-4 w-4 flex-none" />
              {t}
            </li>
          ))}
        </ul>

        <p id={`${id}-privacy`} data-part="privacy" className="text-center text-[0.95rem] leading-relaxed text-muted sm:col-span-2">
          {phoneOnly ? 'Рақамингиз' : 'Исмингиз ва рақамингиз'} фақат сиз билан боғланиш учун ишлатилади.
        </p>
      </div>
    </form>
  );
}
