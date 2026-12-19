# Agenda Odonto

A practice-management system for a single dentist: her patients, their appointments, and the reminders sent to them.

## Language

**Dentist**:
The person who owns the practice. There is exactly one.
_Avoid_: Owner, account

**User**:
Anyone tinyauth lets in (the Dentist, André). All Users see the same practice.
_Avoid_: Account, login

**Patient**:
A person treated by the Dentist, reached through WhatsApp.
_Avoid_: Client, customer

**Appointment**:
A booked time slot for a Patient with the Dentist.
_Avoid_: Schedule, booking, consultation

**Reminder**:
A WhatsApp message sent to a Patient ahead of an Appointment. One Appointment can have several.
_Avoid_: Notification, alert

**Reminder rule**:
A setting that says when a Reminder goes out (how long before the Appointment) and what it says. Every Appointment gets one Reminder per Reminder rule.
_Avoid_: Notification setting, schedule

**Dental plan**:
The insurer that covers a Patient's dental care. "Convênio" in the UI. A Patient has at most one.
_Avoid_: Insurance, health plan

**Insurance card**:
The card a Patient's Dental plan issues, with their card number. "Carteirinha" in the UI.
_Avoid_: Membership card, plan card
