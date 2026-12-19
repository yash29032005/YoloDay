# YoloDay — Build Plan

## Product
Android-first lock-screen day planner for India. Tasks/calendar/notes in app; today's day lives on lock screen, home widget, screensaver (DreamService), and wallpaper.

## Stack (locked 2026-12-19)
- Language: TypeScript everywhere
- App: React Native + Expo (development build, not Expo Go)
- Native Kotlin modules only for: DreamService screensaver, Glance widgets, live/static wallpaper, notifications
- Website: Astro/React + Tailwind, SEO landing + pricing + blog
- Backend later: Node + TypeScript (only for sync/accounts/payments)
- MVP: offline-first, no account, no backend cost

## MVP scope
1. Today screen: tasks in 4 boxes (Now / Important / Later / Someday), add/edit/complete, reminders
2. Lock-screen wallpaper generator (themes, Hindi/Hinglish + English)
3. Home-screen widget (today + next task, check off)
4. Screensaver mode (DreamService) showing today's plan
5. Calendar strip + notes attached to day
6. Share-my-day image/card for WhatsApp/Instagram (viral loop)
7. Pricing: ₹99 lifetime once, account-wise (1 mobile + 1 laptop), pay-first no trial, via Razorpay on web pricing page

## Order of work
1. Clickable prototype (Muse Space: yoloday) — validate look/feel
2. Scaffold Expo TypeScript app on Linux; run on Yash's Android phone
3. Core tasks + local storage (MMKV/SQLite), themes
4. Wallpaper generator + widget + screensaver native modules
5. Marketing website + waitlist/demo video
6. Play Console ($25 one-time), closed testing, launch
7. Marketing: 2 short videos/day (lock-screen before/after), Threads/Reels/Shorts/X, Reddit/Discord/college groups

## Risks / checks
- Name YoloDay has collisions (Yoloday agency yolo.day, Korean app, YOLO apps): verify Play Store, domain, handles, trademark before public launch; keep rename option (Klyora/Vostora/Vostella cleaner)
- Android OEM battery restrictions can delay widgets/reminders: test on real devices
- No iOS device: iOS later via cloud build + TestFlight testers + $99/yr Apple Developer

## Mascot
- Yash leaning Pico the robot (2026-12-19): cream robot, sun antenna, LED face.
- Alternatives generated in assets/: sun-cat, golden puppy, red panda, baby penguin.
