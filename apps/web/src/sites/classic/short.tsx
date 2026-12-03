// The workers.dev A/B page «Қисқа саҳифа» (owner, 2026-12-03: 220 visits, 35 began the form, 16 Leads — «saytni
// structureni o'zgartirib ko'rishimiz kerak»; chosen: the short page, as an A/B test, then «ism emas faqat nomer
// so'ralsin»). Built only for the Worker's own address (MAIN_PAGE=short, `npm run deploy:short`); zeynara.com.uz
// keeps the full page (index.tsx), so the two can be compared ad set against ad set.
//
// What differs from zeynara.com.uz, and nothing else: the same first screen with the form, then the two figures,
// Gulchehra opa's and three customers' filmed stories, the certificate, the bottom form and the footer — every
// explaining section between them left out; no order dialog on arrival; and each form asks only for the number
// (the order goes with the name NO_NAME, which also marks this page's orders in Telegram and the sheet).
// Rules, group, sheet and Pixel are the main site's.
import '@fontsource-variable/montserrat/wght.css';
import '../../styles.css';
import { Landing as Page } from '../../components/landing/Landing';
import { ConfirmAutofillContext, PhoneOnlyContext } from '../../components/landing/OrderForm';
import { AskConcernContext, TelegramChannelContext, TelegramRedirectContext } from '../../lib/concern';
import { ProductPhotoContext } from '../../components/ui/ProductPack';
import { PageCopyContext } from '../../lib/copy';
import { Certificate } from './certificate';
import { MAIN_COPY } from './copy';
import type { PageCopy } from '../../lib/copy';
import { adHero, packPhoto, Stats } from './index';
import { certificate, videos } from './media';
import { VideoRow } from './video-row';

/** Gulchehra opa (the ad's own video) and the three filmed stories with the box in hand. */
const SHORT_VIDEOS = ['story-0', 'story-1', 'story-2', 'story-3'];

/** The main site's wording, its first step without the name. */
const SHORT_COPY: PageCopy = {
  ...MAIN_COPY,
  steps: MAIN_COPY.steps && ['Телефон рақамингизни қолдиринг', ...MAIN_COPY.steps.slice(1)],
};

function ShortProof() {
  const shown = videos.filter((v) => SHORT_VIDEOS.includes(v.name));
  return (
    <section aria-labelledby="ishonch-title" className="bg-paper-2">
      <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
        <Stats />
        {shown.length > 0 && (
          <>
            <h2 id="ishonch-title" className="mt-12 text-[1.8rem] font-extrabold leading-[1.15] tracking-[-0.02em] text-balance sm:text-[2.4rem]">
              Мижозларимиз ўз овози билан
            </h2>
            <VideoRow only={SHORT_VIDEOS} />
            {shown.length > 1 && <p className="mt-2 text-[0.95rem] text-muted sm:hidden">← Бошқа видеоларни кўриш учун суринг →</p>}
            <p className="mt-5 text-[0.95rem] text-muted">Натижалар ҳар бир инсонда турлича бўлиши мумкин.</p>
          </>
        )}
        {certificate.full && <Certificate full={certificate.full} small={certificate.small} spaced={shown.length > 0} />}
      </div>
    </section>
  );
}

export function Landing() {
  return (
    <AskConcernContext.Provider value={true}>
      <TelegramChannelContext.Provider value="https://t.me/zeynare">
        <TelegramRedirectContext.Provider value={true}>
          <ConfirmAutofillContext.Provider value={true}>
            <PhoneOnlyContext.Provider value={true}>
              <ProductPhotoContext.Provider value={packPhoto}>
                <PageCopyContext.Provider value={SHORT_COPY}>
                  <Page hero={adHero} proof={<ShortProof />} popup={false} barOverForms={false} short />
                </PageCopyContext.Provider>
              </ProductPhotoContext.Provider>
            </PhoneOnlyContext.Provider>
          </ConfirmAutofillContext.Provider>
        </TelegramRedirectContext.Provider>
      </TelegramChannelContext.Provider>
    </AskConcernContext.Provider>
  );
}
