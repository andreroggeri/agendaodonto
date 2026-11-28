# Agenda Odonto

A practice-management system for a single dentist: her patients, their appointments, and the reminders sent to them.

## Language

**Dentist**:
The one person who uses the system and owns the practice. There is exactly one.
_Avoid_: User, owner, account

**Patient**:
A person treated by the Dentist, reached through WhatsApp.
_Avoid_: Client, customer

**Appointment**:
A booked time slot for a Patient with the Dentist.
_Avoid_: Schedule, booking, consultation

**Reminder**:
The WhatsApp message sent to a Patient ahead of an Appointment.
_Avoid_: Notification, alert
