"""Small closed-domain retrieval with reproducible, offline LangChain embeddings."""

import math
import re
from collections import Counter
from hashlib import blake2b

from langchain_core.embeddings import Embeddings
from sqlalchemy import select
from sqlalchemy.orm import Session

from .db import Article

CATALOG = [
    (
        "arc",
        "Arc Pro headphones",
        "Arc Pro wireless headphones cost ₹8,999. They offer adaptive noise cancellation, 40 hours of playback, Bluetooth multipoint and USB-C charging. Available in charcoal and sand.",
        "headphone headset anc over ear arc pro",
    ),
    (
        "dot",
        "Dot Air earbuds",
        "Dot Air earbuds cost ₹3,499. Each charge gives 8 hours of playback, or 32 hours with the case. They support Bluetooth 5.3 and IPX4 splash resistance. Available in white and mint.",
        "earbud earphone in ear dot air buds",
    ),
    (
        "beam",
        "Beam Mini speaker",
        "The Beam Mini portable speaker costs ₹4,999. It delivers 20 W stereo sound and 16 hours of playback. It is IP67 water resistant and comes in graphite or blue.",
        "speaker beam mini outdoor waterproof",
    ),
    (
        "pairing",
        "Bluetooth pairing guide",
        "Hold the power button on Arc Pro or Beam Mini for five seconds. For Dot Air, open the case and hold its button for three seconds. When the LED pulses blue, select the device in Bluetooth settings.",
        "pair connect connectivity sync setup reset pairing troubleshoot",
    ),
    (
        "shipping",
        "Delivery policy",
        "Standard delivery is free across India and takes 3–5 business days. Express delivery costs ₹199 and takes 1–2 business days in eligible cities.",
        "shipping delivery ship courier express postage",
    ),
    (
        "returns",
        "Returns & refunds",
        "Request a return within 14 days of delivery with all accessories and the invoice. Refunds reach the original payment method 5–7 business days after inspection. A specialist can start a return.",
        "refund return exchange money back",
    ),
    (
        "warranty",
        "Limited warranty",
        "All products include a 12-month warranty from delivery for manufacturing defects. Accidental damage and normal wear are excluded. Submit your order number and a description for specialist review.",
        "warranty guarantee cover coverage policy defect",
    ),
    (
        "care",
        "Charging & care",
        "Use a USB-C cable and a 5 V adapter. Keep the charging port dry and wipe the product with a soft cloth. Allow up to two hours for a full charge.",
        "clean care charge charger charging adapter battery maintenance",
    ),
]
PRODUCTS = ("arc", "dot", "beam")
STOP = set(
    "a an the of are it i to my on for can is what which please tell me about and in do how you with does your this that would like have".split()
)


def words(text: str) -> list[str]:
    return [w.removesuffix("s") for w in re.findall("[a-z0-9]+", text.lower()) if w not in STOP]


class CatalogEmbeddings(Embeddings):
    """Normalized feature hashing, with catalog synonyms instead of a model download."""

    def embed_query(self, text: str) -> list[float]:
        vector = [0.0] * 384
        for word, count in Counter(words(text)).items():
            digest = blake2b(word.encode(), digest_size=4).digest()
            vector[int.from_bytes(digest, "little") % len(vector)] += math.sqrt(count)
        size = math.hypot(*vector) or 1
        return [value / size for value in vector]

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return [self.embed_query(text) for text in texts]


encoder = CatalogEmbeddings()


def index_catalog(db: Session):
    for slug, title, body, keywords in CATALOG:
        vector = encoder.embed_query(f"{title} {keywords} {keywords} {body}")
        db.merge(Article(slug=slug, title=title, body=body, keywords=keywords, embedding=vector))


def retrieve(db: Session, query: str, product: str | None = None) -> list[Article]:
    terms = set(words(query))
    vector = encoder.embed_query(query)
    stmt = select(Article)
    if db.get_bind().dialect.name == "postgresql":
        stmt = stmt.order_by(Article.embedding.cosine_distance(vector)).limit(8)
    articles = list(db.scalars(stmt))

    # Require lexical evidence as a guard against collisions on an unrelated query.
    def rank(article: Article):
        exact = terms.intersection(words(article.keywords))
        score = sum(a * b for a, b in zip(vector, article.embedding, strict=True))
        return (len(exact), score)

    ranked = sorted(articles, key=rank, reverse=True)
    products = [a for a in ranked if a.slug in PRODUCTS and rank(a)[0]]
    policies = [a for a in ranked if a.slug not in PRODUCTS and rank(a)[0]]
    if policies and (
        policies[0].slug != "care" or not (products or product) or "charging" in terms
    ):
        return policies[:1]
    if products:
        return products[:3]
    if product and terms.intersection(
        words(
            "price cost battery playback color colour hours range sound features available waterproof specification how much buy"
        )
    ):
        return [a for a in articles if a.slug == product]
    if terms.intersection(
        words("catalog catalogue products sell prices recommend compare range options devices")
    ):
        return sorted([a for a in articles if a.slug in PRODUCTS], key=lambda a: a.slug)
    return []
