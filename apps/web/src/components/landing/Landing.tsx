import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { initPixel } from '../../lib/pixel';
import { captureUtm } from '../../lib/utm';
import { Hero, Promises, QuickOrder } from './Hero';
import type { OrderResult } from './OrderForm';
import { OrderForm } from './OrderForm';
import { OrderModal } from './OrderModal';
import {
  About,
  Expert,
  Faq,
  Family,
  Footer,
  Order,
  Process,
  Reviews,
  Risks,
  StickyCta,
  Symptoms,
  Usage,
} from './Sections';

/**
 * `hero`: the main site's own first screen (sites/classic AdHero); without it, the original one. Given
 * as a function, it receives the first order form and places it inside the first screen itself
 * (main site, 2026-11-14: the form was ~900 px down a phone, under the headline and Gulchehra opa);
 * the separate form section under the first screen is then left out.
 * `proof`: what the main site adds right under the first form (real customers' videos, the certificate).
 * `popup: false`: no order dialog on arrival. `popupAfterMs`: when it opens, from the start of loading
 * (main site 2000); unset, it opens as soon as the page is ready (partner site).
 * `barOverForms` (default false, both sites since 2026-10-29): false = the bottom order bar steps aside
 * while a form is on screen, so it can never cover the form's own button.
 * `short` (the workers.dev A/B page, owner 2026-12-03): only the first screen, `proof` and the bottom form;
 * every explaining section between them is left out.
 * The partner site passes nothing, so its page stays exactly as it was.
 */
export function Landing({
  hero,
  proof,
  popup = true,
  popupAfterMs,
  barOverForms = false,
  short = false,
}: {
  hero?: ReactNode | ((form: ReactNode) => ReactNode);
  proof?: ReactNode;
  popup?: boolean;
  popupAfterMs?: number;
  barOverForms?: boolean;
  short?: boolean;
} = {}) {
  const utm = useMemo(() => captureUtm(), []);
  const quickRef = useRef<HTMLElement>(null);
  const orderRef = useRef<HTMLElement>(null);
  const [quickVisible, setQuickVisible] = useState(false);
  const [orderVisible, setOrderVisible] = useState(false);
  /** A form field has focus: the phone keyboard is open, so the order bar steps aside. */
  const [typing, setTyping] = useState(false);
  // One order result for the whole page: once either form succeeds, both show the
  // confirmation and the sticky bar stops asking to order.
  const [order, setOrder] = useState<OrderResult | null>(null);

  useEffect(() => {
    initPixel();
  }, []);

  useEffect(() => {
    const isField = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement;
    const onIn = (e: FocusEvent) => isField(e.target) && setTyping(true);
    const onOut = (e: FocusEvent) => isField(e.target) && setTyping(false);
    document.addEventListener('focusin', onIn);
    document.addEventListener('focusout', onOut);
    return () => {
      document.removeEventListener('focusin', onIn);
      document.removeEventListener('focusout', onOut);
    };
  }, []);

  // Whether the first order form is on screen, so the order bar can point to it.
  useEffect(() => {
    const el = quickRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setQuickVisible(Boolean(e?.isIntersecting)), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // And the bottom form, for `barOverForms: false`.
  useEffect(() => {
    const el = orderRef.current;
    if (barOverForms || !el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setOrderVisible(Boolean(e?.isIntersecting)), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, [barOverForms]);
  const formOnScreen = !barOverForms && (quickVisible || orderVisible);

  // A site's own first screen may carry its own order button ([data-order-button], the main site's
  // AdHero): two order buttons on one screen, the bar steps aside while that one is in view.
  const [heroButtonVisible, setHeroButtonVisible] = useState(false);
  useEffect(() => {
    const el = document.querySelector('[data-order-button]');
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setHeroButtonVisible(Boolean(e?.isIntersecting)), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <>
      <a
        href="#forma"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-xl focus:bg-forest focus:px-4 focus:py-3 focus:text-white"
      >
        Буюртма формасига ўтиш
      </a>
      <main>
        {/* The visitor's path. Most arrive from the Instagram video, which has already named
            the illness and the product, so they are ready to order: the form comes first and
            the symptom check stays right below it for whoever still needs convincing. */}
        {typeof hero === 'function' ? (
          hero(
            // Same id and ref as QuickOrder's section: the header link, early.js and the order bar find it.
            <section id="tez-buyurtma" ref={quickRef} aria-label="Буюртма формаси" className="scroll-mt-4 [--focus-ring:var(--color-forest)]">
              <OrderForm utm={utm} variant="hero" completed={order} onSuccess={setOrder} />
            </section>,
          )
        ) : (
          <>
            {hero ?? <Hero />}
            <QuickOrder sectionRef={quickRef} utm={utm} order={order} onOrdered={setOrder} />
          </>
        )}
        {/* Main site: the proof right under the first form, for whoever scrolls on undecided. Above
            the form (2026-10-28) it pushed the form four phone screens down and orders stopped. */}
        {proof}
        {!short && (
          <>
            <Symptoms />
            <Promises />
            <Risks />
            <Expert />
            <Process />
            <About />
            <Usage />
            <Reviews />
          </>
        )}
        <Order utm={utm} orderRef={orderRef} order={order} onOrdered={setOrder} />
        {!short && (
          <>
            <Faq />
            <Family />
          </>
        )}
      </main>
      <Footer short={short} />
      {/* Always on screen (except while typing), as the owner asked. */}
      <StickyCta visible={!typing && !formOnScreen && !heroButtonVisible} quickFormOnScreen={quickVisible && !order} />
      {/* Over everything: the form meets the visitor instead of waiting to be scrolled to. */}
      {popup && <OrderModal utm={utm} order={order} onOrdered={setOrder} openAfterMs={popupAfterMs} />}
    </>
  );
}
