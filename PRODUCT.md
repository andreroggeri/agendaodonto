# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Decided on the wayfinding map ("Map: Revive Agenda Odonto", issue 191), not yet built:

- Frontend: React single-page app (Vite, TypeScript), TanStack Router, Orval-generated TanStack Query hooks, Mantine (UI kit and `@mantine/form`), FullCalendar v7 for the calendar, Vitest. It lives in `apps/webapp`.
- Backend: Django 5.2 LTS API (`apps/backend`). WhatsApp goes through a Baileys service (`apps/messaging`).
- The current Angular 8 app in `webapp/` is being replaced and is not a design reference.

## Users

One user: the Dentist, Dra. Luana Elisa Doretto Campos. She runs her own single-dentist practice. There are no other roles (no receptionist, no admin role). André also has a login with the same access, for maintenance; he is not a day-to-day user.

Her job in the app is to keep her Appointment book right and make sure Patients show up: see today's Patients, book and move Appointments, mark each one confirmed, no-show or cancelled, and trust that the WhatsApp Reminders go out.

## Product Purpose

A practice-management tool for one Dentist: her Patients, their Appointments, and the WhatsApp Reminders sent before each Appointment. It exists so that Reminders go out on time without her doing anything, and so that the day's schedule is clear at a glance.

Success for Phase 1: Reminders work again, she can run her week from the app, and the existing production data is carried over.

## Positioning

A private tool built for one specific practice, not a product for sale. It sends Reminders from her own WhatsApp Business number, in her own words, on rules she sets. It never has to serve another clinic, so every screen can fit exactly how she works.

## Operating Context

- Mostly used on a laptop at the clinic desk. The phone is for quick checks, so it must work well on a phone too, but the laptop is the main device.
- Patients are reached through WhatsApp. About 8 outbound Reminders a day.
- Patients usually have a dental plan (convênio) with a card number, or pay privately (Particular).
- The app sits behind a home login gate (tinyauth with pocketid). It has no login screen of its own.
- All UI text is Brazilian Portuguese. Dates and times use pt-BR formats and the America/Sao_Paulo time zone.

## Capabilities and Constraints

Phase 1 screens: Appointments (Agenda), Patients, Dental plans (Convênios), Settings for Reminder rules (Lembretes), and WhatsApp pairing and status.

- An Appointment has a date, a duration and a status the Dentist sets by hand: pending, confirmed, no-show, cancelled. Patient replies never change the status automatically.
- Several Reminder rules apply to every Appointment, each with its own timing and message text with placeholders for the Patient name, date and time. Changing a rule shows a preview of the effect before it applies. A Reminder whose time has passed is skipped, never sent late.
- Terminology follows `GLOSSARY.md`: Dentist, Patient, Appointment (not Schedule), Reminder, Reminder rule.
- Later phases, not in Phase 1: patient records with signatures, AI suggested replies in her style, scheduling inference from conversations, insurance card capture, an assistant chatbot, a stats view.
- Out of scope for good: more than one dentist or clinic, other user roles, the official WhatsApp Business API.

## Brand Commitments

- The name shown in the app is the clinic's name, which is her name: **Dra. Luana Elisa Doretto Campos**. "Agenda Odonto" stays only as the codebase and repository name. In tight spaces (such as the phone header) use the short form **Dra. Luana Doretto**.
- There is no logo or brand asset yet.
- The visual direction was chosen in the "Visual redesign and UI kit for the React frontend" ticket (issue 202, prototype on the `prototype/ui-redesign` branch). DESIGN.md has not been written yet.

## Evidence on Hand

- A copy of the production database (about 10.3k Appointments and 3.2k Patients). It is real patient data: never use it in mocks, screenshots, issues or anything public. Use invented names.
- The repository is public, so nothing patient-related may appear in it.
- No testimonials, metrics or other proof material exist, and none should be invented.

## Product Principles

1. Today comes first. What she needs right now (the next Patient, today's list) is visible without searching.
2. One tap for the common action. Confirming, marking a no-show or cancelling should never take a form.
3. Nothing surprising happens to Patients. Reminders follow her rules, changes are previewed before they apply, and nothing is sent late.
4. Built for one person. No settings, roles or options that only a multi-clinic product would need.
5. Patient data stays private. It never leaves her systems and never shows up in public places.
