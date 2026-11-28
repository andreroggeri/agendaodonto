from rest_framework import serializers

from reminders.serializers import ReminderSerializer

from .models import Appointment


class AppointmentSerializer(serializers.ModelSerializer):
    # Flat, read-only copies so the Agenda can show and call the Patient without a second request.
    patient_name = serializers.CharField(source="patient.name", read_only=True)
    patient_phone = serializers.CharField(source="patient.phone", read_only=True)
    reminders = ReminderSerializer(many=True, read_only=True)

    class Meta:
        model = Appointment
        fields = ["id", "patient", "patient_name", "patient_phone", "start", "duration", "status", "reminders"]
