from rest_framework import serializers

from .models import DentalPlan


class DentalPlanSerializer(serializers.ModelSerializer):
    class Meta:
        model = DentalPlan
        fields = ["id", "name"]

    def validate_name(self, name: str) -> str:
        # The database constraint ignores case, which DRF's own unique check cannot express.
        others = DentalPlan.objects.filter(name__iexact=name)
        if self.instance is not None:
            others = others.exclude(pk=self.instance.pk)
        if others.exists():
            raise serializers.ValidationError("Já existe um convênio com este nome.")
        return name
