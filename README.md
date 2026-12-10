# SWISF 2027 — SUNRAY World Innovation Summit & Festival

Website for **SUNRAY – World Innovation Summit & Festival 2027**, Shillong, Meghalaya.
Organised by **E-Cell, NIT Meghalaya**, co-organised by **BSE**. The design follows the printed brochure:
two-tone headings, gold cloud and circuit ornaments, outlined icon circles and the cream / navy / saffron palette.

**Stack:** React 18 · Vite 5 · TypeScript · Tailwind CSS 3 · React Router 6 · Framer Motion 11 · lucide-react

| Route | Page |
| --- | --- |
| `/` | Home: full-screen sunrise hero with countdown and ticker, then one-screen panels: welcome letter, About SWISF 2027, Why the Northeast; boxed closing banner |
| `/experience` | One screen with a **Day / Night** switch: the Summit by Day, or the Festival by Night (`/experience#festival` opens at night) |
| `/project-sunray` | One screen: The Next Generation, the Project Sunray journey and schools sign-up |
| `/mascots` | Meet the mascots: a split dawn/night opening screen, then one screen each for Sun and Ray, and "Together they are SUNRAY" |
| `/sponsors` | co-organised by BSE, partner categories marked “Coming soon” (`#partner-with-us`), collaborate banner, partner logo wall |
| `/team` | The organising team, department by department, with an index of departments that follows you down the page (`/team#design` opens at Design). Read from `src/data/organising-team.json` |
| anything else | 404: "The sun hasn't risen here" |

---

## 1. Run it locally

Requires **Node.js 18.18 or newer**.

```bash
npm install
npm run dev        # http://localhost:5173
```

Other scripts:

```bash
npm run build      # type-check, then production build into dist/
npm run preview    # serve the production build locally
npm run typecheck  # TypeScript only
```

## 2. Before you publish: set your domain

Replace `https://example.com` with your real domain in these three places:

1. **`.env`**: `VITE_SITE_URL=https://your-domain.in` (used for canonical links, Open Graph tags and the Event JSON-LD)
2. **`public/robots.txt`**
3. **`public/sitemap.xml`**

## 3. Deploy to Hostinger (shared hosting, `public_html`)

1. Run `npm run build`.
2. In Hostinger **File Manager** (or FTP), open `public_html/` and delete any old site files.
3. Upload **the contents of `dist/`** (not the `dist` folder itself) into `public_html/`.
   - `dist/.htaccess` is a hidden file. Enable *Show hidden files* in File Manager and make sure it was uploaded.
     It sends every page URL to `index.html`, so links such as `/team` work when opened or refreshed directly.
     It also turns on compression and long-term caching for the fingerprinted assets.
4. Open your domain and refresh a deep link (e.g. `/sponsors#partner-with-us`) to confirm routing works.

If a deep link shows a Hostinger 404, the `.htaccess` file is missing or `mod_rewrite` is off. Re-upload it.

### GitHub Pages

Every push to `main` builds and deploys the site through `.github/workflows/deploy.yml`.

In the repository's **Settings → Pages**, **Source** must be **GitHub Actions**. With *Deploy from a branch*, Pages publishes
the raw source files over the built site, and the page is blank.

Links such as `/swisf-2027/team` work when opened or refreshed directly because the workflow copies `index.html` to `404.html`.
Visitors see the right page, but it's sent with a 404 status, so search engines may skip those URLs. Use Hostinger for the real launch.

## 4. Editing content

All text, lists and icons live in typed data files. You don't need to touch any component to change the copy.

| File | What it controls |
| --- | --- |
| `src/data/site.ts` | Event name, tagline, dates, location, **countdown**, phone, email, **social links**, navigation, organiser blurb, per-page `<title>`/description |
| `src/data/home.ts` | **Hero** (title lines, buttons, ticker), welcome letter, three pillars, About text, "At a glance" stats, Why the Northeast, the eight states, region/SWISF lists, closing banner |
| `src/data/summit.ts` | Experience page title and Day/Night labels, Summit activities (8), conversation topics |
| `src/data/festival.ts` | Festival copy, highlights, closing line |
| `src/data/sunray.ts` | Project Sunray copy, the four journey steps, schools call-to-action |
| `src/data/mascots.ts` | Sun and Ray: names, taglines, descriptions, what they stand for, the labels on their artwork; "Together they are SUNRAY" |
| `src/data/partners.ts` | BSE card, partner categories (“Coming soon”), **partner logo list** |
| `src/data/organising-team.json` | The **organising team**: department → person → designation and picture (see below) |
| `src/data/team.ts` | Team page text; reads the JSON file above |

Icons are [Lucide](https://lucide.dev/icons/) components. To change one, import another name from `lucide-react` at the top of the data file.
Accent colours are `'royal' | 'saffron' | 'teal' | 'violet' | 'crimson' | 'gold'`.

### Countdown and dates

In `src/data/site.ts → countdown`:

```ts
countdown: {
  enabled: true,                          // false hides it
  target: '2027-04-25T09:00:00+05:30',    // opening day (IST)
  targetLabel: '25 April 2027',
  datesToBeAnnounced: true,               // shows "Dates to be announced"
},
```

### Hero buttons

`hero.register` in `src/data/home.ts`. Until registrations open, **Register Interest** opens an email to the organisers.
When a registration page exists, point the button in `src/components/sections/Hero.tsx` at it.

### Social links

`site.socials` in `src/data/site.ts`. LinkedIn and YouTube are **placeholder search links**. Paste the official page URLs.

### The organising team

`/team` reads `src/data/organising-team.json`: department → person → designation and picture.

```json
{
  "Design": {
    "Alfred": { "designation": "Head", "picture": "organising-team/alfred.webp" },
    "Bhanu": { "designation": "Member", "picture": "organising-team/bhanu.webp" }
  },
  "Vigilance": {}
}
```

- Departments and people appear in the order they are written. A department with nobody in it stays hidden until you add someone.
- Someone in two departments (an anchor who is also a secretary, say) is listed in both and counted once in the "People" total.
- `picture` is the file's path inside `src/assets/images/`; team pictures live in `src/assets/images/organising-team/`.
  A path from the project root (`src/assets/images/organising-team/alfred.webp`) works too.
- Photos are shown in a 4:5 arched frame, cropped from the centre with the face kept near the top. Export them at about
  **400×500, WebP, quality 75** (15–40 KB each), e.g. with [Squoosh](https://squoosh.app). Square photos work too; the sides are trimmed.
- Everyone without a photo has a **placeholder crest**: their initials in a kamon-style crest over the Meghalaya hills.
  The colours and pattern come from their name, so each crest is unique and never changes.
  To swap in a photo, save it over the crest file with the same name.
- Add someone without a picture (or with a picture that isn't there yet) and the page draws their crest itself. No file is needed.
- Heads are labelled in saffron and secretaries in royal blue; other designations are gold.
- While `npm run dev` is running, the browser console warns about pictures it can't find and photos wider than 1000px.
- Edits show up after the next build: a push to `main` for GitHub Pages, or `npm run build` and a fresh upload for Hostinger.

### Adding partner logos

The "Our 2027 Partners" logo wall on `/sponsors` stays hidden until the list has an entry. In `src/data/partners.ts`:

```ts
import acmeLogo from '../assets/logos/acme.webp';

export const partners: Partner[] = [
  { name: 'Acme Ventures', logo: acmeLogo, url: 'https://acme.example', tier: 'Associate Partner' },
];
```

Logos show in grayscale and turn to colour on hover. Transparent PNG/WebP, at least 400px wide, works best.

### Brochure download

The "Download Brochure (PDF)" buttons link to `public/swisf-2027-brochure.pdf`. Replace that file to update it (keep the name).

## 5. Images

### Mascot art

`src/assets/images/mascots/` holds each mascot in three layers (body, left wing, right wing) so the wings can beat, each at two
sizes that the browser chooses between, plus a small portrait and `layout.json`, which says where each wing sits and where its
shoulder is. All of it is generated, and nothing here runs in the browser.

The supplied art is only 484×600, so the current files were enlarged 4× with [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN)
(the portable `realesrgan-ncnn-vulkan` download, which isn't part of this project). The AI redraws the fine detail, so
check faces, hands and the badges after a re-run. To regenerate (needs Pillow and numpy):

```bash
python scripts/cut-mascots.py path/to/sun.png path/to/ray.png --upscaler path/to/realesrgan-ncnn-vulkan.exe
```

If you get a real high-resolution export of the same pictures, leave out `--upscaler`: real detail always beats an upscale.


Every image is in `src/assets/images/` or `src/assets/logos/` as WebP. **[`src/assets/images/README.md`](src/assets/images/README.md)** lists each file, what it shows, where it's used and where it came from.
To swap an image, replace the file and keep the same name (ideally similar proportions).

The official SWISF logo lives in `src/assets/logos/` in four crops, all cut from the supplied artwork without stretching:
`swisf-emblem.webp` / `swisf-emblem-sm.webp` (the sunrise emblem only — navbar, hero, 404), `swisf-logo.webp` (full logo with the
navy wordmark, for cream) and `swisf-logo-dark.webp` (cream wordmark, for navy — footer, mobile menu, closing banner).
Render them with the `SwisfEmblem` and `SunrayLockup` components, which keep the artwork's proportions.

Social sharing image: `public/og-image.jpg` (1200×630). Favicon: `public/favicon.png` and `public/apple-touch-icon.png` (centre of the emblem on navy).

## 6. Project structure

```
src/
  main.tsx, App.tsx, index.css        entry, routes + page transitions, global styles
  routes/                              Home, Experience, ProjectSunray, Sponsors, Team, NotFound
  components/
    layout/                            Navbar, MobileSidebar, Footer, PageShell, ScrollToTop
    ui/                                SectionHeading, Eyebrow, IconCircle, Button, DividerLabel, Reveal, LogoLockup,
                                       SunrayLockup, SwisfEmblem, Countdown, Marquee, Seal (+ MotifWatermark), Motto,
                                       SocialLinks, icons
    ornaments/                         GoldCloud, CircuitTraces, DottedGlobe, SkylineStrip, Lantern, LatticeBorder,
                                       MandalaWatermark, ArcFrame, StarField, Decor, Motif, Particles (GoldDust, FallingPetals,
                                       SkyLanterns), PrayerFlags, Seigaiha, Fireworks, AtomOrbit, Enso, MascotArt, Ridge, RisingSun,
                                       PortraitCrest
    sections/                          Hero, Welcome, AboutSwisf, WhyNortheast, StatesRing, HomeCta,
                                       DayNightToggle, SummitByDay, FestivalByNight, NextGeneration, MascotsHero, MeetSun,
                                       MeetRay, MascotCopy, MascotsTogether, Partners, TeamHero, TeamGrid, StatCounter
  data/                                site, home, summit, festival, sunray, mascots, partners, team (+ organising-team.json)
  hooks/                               useCountdown, useScrolled, usePageMeta, useScrollReveal, usePauseOffscreen, usePointerLean
  lib/                                 accents (colour → class maps), cn, cssVars, random (seeded ornaments)
  assets/images, assets/logos          WebP artwork
scripts/cut-mascots.py                 turns the mascot artwork into the layered WebPs (dev only)
public/                                .htaccess, favicon.png, apple-touch-icon.png, og-image.jpg,
                                       robots.txt, sitemap.xml, swisf-2027-brochure.pdf
```

## 7. Design tokens

Defined in `tailwind.config.ts` (and mirrored as CSS variables in `src/index.css`):

| Token | Hex | Use |
| --- | --- | --- |
| `navy` / `navy-deep` | `#0E1A3D` / `#0A1230` | headings line 1, dark panels, footer |
| `cream` / `cream-2` | `#FAF6EE` / `#F4EDE0` | page backgrounds (alternating) |
| `gold` / `gold-soft` | `#C9A24A` / `#E6CF94` | ornaments, rules, focus ring |
| `saffron` | `#E07B39` | headings line 2, eyebrows, accents |
| `royal` · `teal` · `violet` | `#3B5BB5` · `#1F7A6A` · `#7A4FB0` | icon accents |
| `crimson` | `#B5122B` | SWISF · 2027, lanterns, knots |
| `ink-muted` · `line` | `#4A5068` · `#E7DCC8` | body copy, borders |

Brochure saffron and gold are too light for small text on cream, so text uses slightly deeper `*-ink` versions of the same hues
(`saffron-ink`, `gold-ink`, `teal-ink`) to pass WCAG AA. Ornaments, icons and borders keep the exact brochure colours.

### Layout: one screen per section

On desktop, the Home panels, the Experience page and Project Sunray are each exactly one screen tall below the navbar
(`min-h-panel` = `100svh − 76px`); the home hero fills the whole screen behind a transparent navbar. Inside a panel
(`.panel`), headings, copy and spacing scale with the viewport height (`vh` clamps), so the content fits from 1024×768 up to
1920×1080. On phones the panels simply grow with their content. If you add copy to a panel, check it at 1366×768 and 1024×768.

### Cultural motifs

Seigaiha waves, prayer flags (lung ta), a dharma wheel at the centre of the eight-states diagram, an ensō brush circle
and crimson hanko seals sit alongside the brochure's clouds, knots and lanterns. The seals and the faint background
watermarks carry line-art motifs rather than characters — rising sun, plum blossom, endless knot, lantern, lotus,
auspicious cloud and the Northeast hills (`src/components/ornaments/Motif.tsx`). Use them with
`<Seal motif="blossom" meaning="Welcome" />` or `<MotifWatermark motif="cloud" className="…" />`.

## 8. Accessibility and motion

- Scroll animations (`Reveal`, section headings, seals, stat counters) replay every time they scroll into view and run in
  reverse when you scroll back up past them. The trigger is in `src/hooks/useScrollReveal.ts`.
- Semantic landmarks, one `<h1>` per page, skip link, alt text on every meaningful image (decorative art has empty alt).
- Gold focus rings; all buttons and links have touch targets of 44px or more.
- Mobile menu: focus is trapped inside, Esc / overlay / link click closes it, focus returns to the menu button, and body scroll is locked.
- The Day / Night switch is a tablist: arrow keys, Home and End move between the two.
- `prefers-reduced-motion` turns off every non-essential animation (photo zoom, god-rays, fog, gold dust, petals, flags, fireworks,
  sky lanterns, glints, tickers, clouds, lanterns, globe, reveals, page transitions). Looping effects animate only
  `transform` and `opacity`, and particles are seeded so they never re-shuffle between renders.
- To keep a page smooth, loop only `transform` and `opacity` on HTML elements or a whole `<svg>`, which run on the compositor. Looping
  anything else (`background-position`, `stroke-dashoffset`, shapes inside an SVG, `<animateMotion>`) repaints on the main thread every
  frame, as long as it runs and even when it is off screen. `usePauseOffscreen` stops the loops in a section or SVG while it is out of view.

---

## 9. Backend (optional)

`backend/` holds the API for the site: native forms instead of the Google Forms and mailto links, a live partner logo wall, and (when the organisers are ready) event and workshop registration, payments, certificates and an admin dashboard. See **[backend/README.md](backend/README.md)**.

The website does not need it. It switches on only when it is built with `VITE_API_URL` set:

```bash
VITE_API_URL=https://api.your-domain.in npm run build
```

For GitHub Pages, add a repository **variable** (Settings → Secrets and variables → Actions → Variables) named `VITE_API_URL`; the deploy workflow passes it to the build. Leave it unset and the site behaves exactly as before.
