import django_filters

from .models import Appointment


class AppointmentFilter(django_filters.FilterSet):
    class Meta:
        model = Appointment
        # The Agenda asks for one week: start__gte=<monday 00:00>&start__lt=<next monday 00:00>.
        fields = {"start": ["gte", "lt"], "patient": ["exact"]}
