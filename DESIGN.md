# Ekklesphere — Design System & Demo Video Production Guide

This document defines Ekklesphere's visual identity, exact design tokens, typography, component anatomy, motion language, and screen-by-screen shot list for creating product demo videos, motion graphics, and promotional visuals.

---

## 1. Brand Identity & Tone

- **Brand Name:** Ekklesphere (`ekklesphere` wordmark in lowercase geometric lockup)
- **Tagline / Hero Statement:** *"Make room for **ministry.**"* (`ministry.` set in italic `Fraunces` gold)
- **Sub-positioning:** *"Church operations, clarified."* / *"Church management made human."*
- **Emotional Direction:** Calm, warm, dignified, and operationally sharp — blending hospitality photography with clean software clarity.
- **Voice for Demo VO & Lower-Thirds:** Warm, practical, respectful of church teams, zero tech jargon overload. Lead with people and care before features.
- **Core Logo Asset:** `/assets/aistudio/ekklesphere-logo-white_9e8885a3.png` (white-on-transparent PNG)
  - On dark surfaces (`#0b1f33`, `#071524`, `#0D0D22`, `#6D5CF2`): render pure white (`brightness-100`).
  - On light surfaces (`#f7f3ec`, `#F8F9FD`, `#ffffff`): render deep ink (`brightness-[0.10]`).
  - Clear space: minimum `1x` cap height around the mark. Never stretch, recolor to neon, or add drop shadows directly onto the wordmark.

---

## 2. Three Visual Worlds

Ekklesphere intentionally separates its marketing site, operational workspace, and tenant church storefronts so every touchpoint feels purpose-built. Keep these palettes distinct in video transitions.

### A. Editorial Marketing & Legal World (`/`, `/privacy`, `/terms`, `/data-deletion`)
Warm parchment, deep sanctuary navy, and liturgical gold — cinematic and trustworthy for **intros, storytelling beats, pricing, and outros**.

| Token / Role | Hex | Usage |
| :--- | :--- | :--- |
| Parchment Canvas | `#f7f3ec` | Primary page background, sticky header (`92%` + blur), trust strip, story section |
| Warm Stone Band | `#eee8dc` | Pricing / demo CTA band background |
| Card Ivory | `#fffdf9` | Pricing cards, legal callouts, elevated surfaces |
| Hairline Border | `#dfd8cc` / `#d6cfc2` | Section dividers, card borders (`#ece6da` subtle inner rule) |
| Sanctuary Navy | `#0b1f33` | Primary ink, footer, floating quote cards, closing CTA banner |
| Deep Hero Navy | `#071524` | Hero backdrop, scrim overlays, dark button text on gold |
| Sanctuary Gold (Primary) | `#e1ad3f` | Primary CTA pill, pull-quote mark, hover accents (`#f0bf55` hover) |
| Soft Gold Highlight | `#f4d58b` / `#f0c66a` | Hero kicker, italic serif emphasis word on dark backgrounds |
| Antique Gold Rule | `#c8962e` / `#9c6912` | Thin editorial dividers, underline accents, link hover on parchment |
| Secondary Slate | `#4f5c66` / `#5c6876` / `#647180` | Body descriptions, plan details, meta labels |
| Blush Avatar Fill | `#e5b49e` | Story testimonial avatar fallback |

**Hero Scrim Recipe (for video title cards over footage):**
- Base dim: `#071524` at `30%`
- Left-to-right gradient: `#071524` (`92%` → `70%` → `25%`)
- Bottom-to-top vignette: `#071524` (`85%` → `0%` → `35%`)

---

### B. Application Workspace World (Admin, Member, Usher, Creator Console)
Crisp indigo-tinted workspace supporting full **Light** and **Dark** themes — use for **UI walkthroughs, mobile mockups, and feature demos**.

#### Light Mode (Default Demo Clarity)
| CSS Variable | Hex | Role |
| :--- | :--- | :--- |
| `--page` | `#F8F9FD` | Outer canvas behind floating portal shell (HTML body fallback `#E6E7F0`) |
| `--panel` | `#F6F7FC` | Main portal sheet container |
| `--card` | `#FFFFFF` | Inner KPI cards, modals, tables, popovers |
| `--ink` | `#1D1B3A` | Primary headings, labels, numbers |
| `--muted` | `#666A86` | Secondary descriptions, captions, inactive text |
| `--line` | `#E9EBF5` | Hairline borders and dividers |
| `--brand` | `#6D5CF2` | Primary indigo brand, navigation rail, active tabs, CTA buttons, PWA `theme-color` |
| `--bi` | `#FFFFFF` | Foreground ink on `--brand` surfaces |
| `--tint` | `#EFEDFF` | Soft active badge / chip / hover surface tint |
| `--dash` | `#CBC6F7` | Dashed placeholder borders & focus rings |
| `--mint` / `--mintink` | `#7AD3B6` / `#12503D` | Success pills, verified check-ins |
| `--green` | `#4FBF98` | Present / active / synced indicators |
| `--pink` / `--pinkink` | `#FFE2E6` / `#C9314F` | Absentee alerts, warning chips, missed SLA |
| `--red` | `#EF5A6F` | Destructive / error / high-priority badge |

#### Dark Mode (Dramatic Feature Reveals & Evening B-Roll)
| CSS Variable | Hex | Role |
| :--- | :--- | :--- |
| `--page` | `#0D0D22` | Outer canvas |
| `--panel` | `#14142E` | Main portal sheet container |
| `--card` | `#1D1D3D` | Elevated cards and modals |
| `--ink` | `#F2F2FA` | Primary text |
| `--muted` | `#A9ACC8` | Secondary text |
| `--line` | `#2D2D55` | Subtle dividers and borders |
| `--brand` | `#8C7DFF` | Brightened electric indigo for dark contrast (nav rail `#5E4EE0`/95%) |
| `--bi` | `#12122B` | Contrast ink on brightened brand fills |
| `--tint` | `#2A2A55` | Soft active fill |
| `--dash` | `#3B3B72` | Dashed borders |
| `--pink` / `--pinkink` | `#4A2229` / `#FF9AAA` | Dark-mode alert badge |

**Workspace Elevation:**
- Light `--sh`: `0 10px 30px rgba(60, 50, 140, 0.09)`
- Light `--sh2`: `0 12px 32px rgba(60, 50, 140, 0.18)`
- Portal Shell Shadow: `0 20px 60px rgba(60, 50, 140, 0.12)`
- Dark `--sh`: `0 10px 30px rgba(0, 0, 0, 0.35)`
- Dark `--sh2`: `0 12px 32px rgba(0, 0, 0, 0.50)`

---

### C. Multi-Tenant Church Home Template (`ChurchHomePage`)
Per-church customizable CSS-variable storefront theme (default fallback values):

| Role | Light Mode | Dark Mode |
| :--- | :--- | :--- |
| Primary Accent (`brand`) | `#D97706` (Amber) | `#F59E0B` |
| Deep Surface (`deep`) | `#102A22` (Sanctuary Forest) | `#0B1D17` |
| Page Background (`bg`) | `#FAF8F4` (Warm Alabaster) | `#0E1714` |
| Primary Text (`text`) | `#16221D` | `#F1F5F2` |

---

## 3. Typography

Loaded from Google Fonts in `index.html`:

| Role | Font Family | Weights / Style | Usage |
| :--- | :--- | :--- | :--- |
| **UI & Headlines** | `Plus Jakarta Sans` | 300–800 (normal & italic) | Primary headings, navigation, body copy, buttons, KPIs |
| **Editorial Accent** | `Fraunces` (`.font-display`) | 500, 600, 700 (italic emphasis at 400/500) | Single-word hero emphasis (*ministry.*, *made human.*), pull quotes, church wordmarks |
| **Code / Data / Tokens** | `JetBrains Mono` | 400, 500, 600 | QR pass IDs, GPS coordinates, phone/reference tokens, timestamps |

### Type Scale & Rules
- **Hero Display Headline:** `clamp(2.5rem, 5.4vw, 4.75rem)`, `line-height: 0.98`, `tracking: -0.035em`, bold white with italic gold `Fraunces` climax word.
- **Section Eyebrow / Kicker:** `10px–11px`, bold uppercase, `tracking: 0.14em–0.20em` (`#f4d58b` on dark, `#7c6d58` on parchment).
- **Section Headline:** `2xl` → `4xl` → `2.65rem`, `leading: 1.12`, `tracking: -0.03em`.
- **Body Copy:** `15px–17px` hero subtitle, `12px–14px` UI body, generous line-height (`relaxed`).
- **Numbers & KPIs:** Always use `tabular-nums` so counters and clocks animate without horizontal jitter.

---

## 4. Layout, Radii & Signature Components

### Signature Shell Architecture (Workspace)
- **Desktop:** Rounded outer sheet (`max-w-[1360px]`, `rounded-[36px]`, subtle border) floating on `#F8F9FD` / `#0D0D22` with a **left-docked electric indigo navigation rail** (`w-[64px]`, `rounded-r-[28px]`, `#6D5CF2/95`).
- **Curved Active Rail Tab (`.side-curved-tab`):** Iconic concave radial-gradient cutouts (`26px` radius) above and below the active rail item on desktop (`>=1024px`). Highlight this detail in close-up pan shots!
- **Mobile (`<1024px`):** Floating translucent bottom navigation dock (`rounded-2xl sm:rounded-full`, safe-area padded, `grid-cols-5` for Usher Station) with `>=46px` touch targets and crisp icon + 10px short label.
- **Hidden Scrollbars:** Smooth native scrolling with scrollbars hidden across all browsers for spotless screen recordings.

### Corner Radii
- Marketing CTAs & Navigation Chips: `rounded-full` (pills)
- Pricing Cards, Quote Callouts, Forms: `rounded-xl` (`12px`)
- Hero Banners & Media Frames: `rounded-2xl` (`16px`)
- Workspace Portal Shell: `rounded-2xl` (mobile) → `rounded-3xl` (tablet) → `rounded-[36px]` (desktop)
- Rail Tooltips & Action Buttons: `rounded-[14px]` (`14px`) / `rounded-xl` (`12px`)

### Reusable High-Value UI Patterns to Feature
1. **Live Attendance Counters & KPI Cards** (`tabular-nums`, crisp soft indigo shadows, mint/rose status deltas)
2. **Dual-Mode Usher Door Station** (Roster, Camera QR Scanner, Visitor Registration, Offline Sync badge, Settings)
3. **Member Mobile Pass** (Home Pass & Geofence Check-in, Events & Church Wall, Tithes & Offering, Profile)
4. **Visitation & First-Timer Capture Modal** + **QR Visitor Connect Card** (full contact, residence, landmark/directions, prayer request, preferred ministry, auto-routed follow-up)
5. **Custom Church Message Templates** (SMS/Email/Leader Reminder with `{{firstName}}`, `{{churchName}}`, `{{serviceTime}}` placeholders)
6. **Pastoral Care Follow-Up Queue** (absentee alerts, first-timer SLAs, cell leader routing)
7. **Editorial Pricing Strip** (3-column `#fffdf9` cards with `#d6cfc2` borders → gold hover border → *"Start 14-day trial"*)

---

## 5. Motion & Animation Language

Match video editing curves and transitions to the live app's CSS choreography:

- **Primary Panel Enter (`.ekkle-panel-enter`):**
  - Duration: `160ms`
  - Curve: `cubic-bezier(0.16, 1, 0.3, 1)` (fast crisp arrival, gentle settle — exponential ease-out)
  - Transform: `translate3d(0, 4px, 0)` → `translate3d(0, 0, 0)` + `opacity: 0 → 1`
- **Interactive Hover Lift:** `-translate-y-0.5` (`2px` rise) on primary gold hero CTA; `active:scale-95` tactile press on touch rail buttons.
- **Trust Logo Marquee (`.ekkle-logo-marquee-track`):** Linear continuous horizontal scroll (`28s` loop), soft edge fade mask (`transparent 0% → #000 6% → #000 94% → transparent 100%`), pauses on hover.
- **Recommended Video Editing Transitions:**
  - Marketing → Product UI: Clean `220ms` match-cut or subtle scale-push (`1.04 → 1.0`) easing with `cubic-bezier(0.16, 1, 0.3, 1)`.
  - Tab/Screen switches: Quick `160ms–200ms` cross-dissolve + `4–8px` upward nudge (mirroring `.ekkle-panel-enter`).
  - Avoid bouncy springs, glitch effects, or neon glows — keep motion composed and human.
- **Reduced Motion:** App respects `prefers-reduced-motion: reduce`.

---

## 6. Photography & Visual Assets Inventory

Existing high-resolution photography in `src/assets/images/` available for B-roll, thumbnails, overlays, and slide-ins:

| File | Subject / Best Video Use |
| :--- | :--- |
| `ekklesphere_app_banner_1797529001917.jpg` | Sunlit sanctuary foyer: usher welcoming family with tablet & QR pass (Hero opening frame) |
| `demo_worship_gathering_1797529912343.jpg` | Warm wood-and-glass sanctuary congregation (Closing CTA / outro backdrop) |
| `church_hero_gathering_1793382942555.jpg` | Full congregation worship gathering (Establishing church atmosphere) |
| `platform_people_directory_1797529911381.jpg` | People / community connection ("Know your people.") |
| `platform_service_planning_1797529911651.jpg` | Service coordination ("Make plans that move.") |
| `platform_pastoral_care_1797529911616.jpg` | Pastoral care & hospitality ("Care, with context.") |
| `story_pastor_community_1797529912078.jpg` | Pastor & community story portrait (Testimonial / social proof beat) |
| `hero_phone_mockup_1793463232363.jpg` | Mobile pass close-up mockup |
| `member_phone_smile_1793463247316.jpg` | Smiling member holding phone pass (Member experience beat) |
| `mobile_checkin_kiosk_1793382943688.jpg` | Door kiosk / usher check-in scene |
| `pastor_analytics_screen_1793382943780.jpg` | Pastor reviewing attendance analytics |

**Photography Treatment:** Warm daylight, natural skin tones, authentic sanctuary architecture, subtle depth of field. Never use cold blue sterile stock office shots.

---

## 7. Demo Video Storyboard Structure (Recommended 60–90s Cut)

| Time | Scene / Beat | Surface Palette | Visual Focus | On-Screen Headline |
| :--- | :--- | :--- | :--- | :--- |
| `0:00–0:08` | **Cold Open / Hook** | Hero Navy `#071524` + Gold `#f4d58b` | Slow push-in on `ekklesphere_app_banner` with navy scrim | *"Make room for **ministry.**"* |
| `0:08–0:18` | **Landing Overview** | Parchment `#f7f3ec` | Scroll from Trust Strip marquee → Platform 3-pillar cards (*Know your people*, *Make plans that move*, *Care, with context*) | *"Church operations, clarified."* |
| `0:18–0:32` | **Sunday Door & Automatic Check-In** | Workspace Light (`#F8F9FD` / `#6D5CF2`) | Split screen: Member phone auto-geofence check-in + Usher Station QR scan & offline sync dock | *"Zero queues. Automatic arrivals."* |
| `0:32–0:44` | **First-Timers & Visitation** | Workspace Light (`#FFFFFF` card on `#F8F9FD`) | Open Visitation Capture Modal + QR Visitor Connect Card showing directions, prayer request, & preferred ministry | *"Every visitor welcomed & followed up."* |
| `0:44–0:58` | **Pastoral Care & Custom Messaging** | Workspace Dark (`#0D0D22` / `#8C7DFF`) | Dramatic light-to-dark wipe into Pastoral Follow-Up Queue + custom SMS/Email template variables (`{{firstName}}`) | *"Care with context. Never miss a member."* |
| `0:58–1:08` | **Multi-Tenant Church Home & Mobile** | Church Home (`#FAF8F4` / `#102A22` / `#D97706`) | Quick swipe across Church Home hero, service times, events & giving dialog | *"Your church's own digital front door."* |
| `1:08–1:20` | **Social Proof & Outro CTA** | Navy `#0b1f33` + Gold `#e1ad3f` | `demo_worship_gathering` backdrop, pastor quote overlay, pricing summary, Ekklesphere white wordmark | *"Start your 14-day free trial."* |

---

## 8. Video Frame & Safe-Zone Specs

- **16:9 Master (YouTube / Landing Embed):** `1920 × 1080` (30fps or 60fps for crisp UI scroll capture). Keep text/lower-thirds inside the center `1680 × 940` safe zone.
- **9:16 Vertical Cut (Reels / TikTok / Shorts):** `1080 × 1920`. Feature the mobile Usher bottom dock & Member Pass directly — they already use `>=46px` touch targets and clean single-line labels.
- **Browser Capture Settings:** Capture the app at `1440 × 900` (`2x` Retina DPR) so the `max-w-[1360px]` rounded-`[36px]` shell and curved indigo rail sit centered with soft outer canvas framing.
- **Clean Recording Tips:**
  - Hide browser chrome, bookmarks, and cursor idle jitter.
  - Record both **Light Mode** (clean daylight operations) and **Dark Mode** (premium contrast reveal for analytics & pastoral care).
  - Use the built-in **System Settings → Live Proximity Radar** for smooth live check-in demo animation without spoofing device GPS.

---

## 9. Quick Reference Swatch Strip

```text
Editorial Marketing : #f7f3ec  #eee8dc  #fffdf9  #0b1f33  #071524  #e1ad3f  #f4d58b  #c8962e
Workspace Light     : #F8F9FD  #F6F7FC  #FFFFFF  #1D1B3A  #666A86  #6D5CF2  #EFEDFF  #4FBF98  #EF5A6F
Workspace Dark      : #0D0D22  #14142E  #1D1D3D  #F2F2FA  #A9ACC8  #8C7DFF  #2A2A55  #4A2229  #FF9AAA
Church Home Default : #FAF8F4  #102A22  #D97706  #16221D  |  Dark: #0E1714  #0B1D17  #F59E0B  #F1F5F2
```
