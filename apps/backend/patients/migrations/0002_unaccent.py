from django.contrib.postgres.operations import UnaccentExtension
from django.db import migrations


class Migration(migrations.Migration):
    # Patient search ignores accents ("jose" finds "José").
    dependencies = [("patients", "0001_initial")]

    operations = [UnaccentExtension()]
