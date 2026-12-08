from django.db import migrations
from pgvector.django import VectorExtension


class Migration(migrations.Migration):
    # Enables pgvector for StyleExample embeddings.
    dependencies = [("conversations", "0002_chatmessage_transcript_status")]

    operations = [VectorExtension()]
