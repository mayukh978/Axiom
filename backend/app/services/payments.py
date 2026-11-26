"""Pluggable payment provider interface. No payment processing is implemented.

With PAYMENT_PROVIDER=none, paid plans cannot be purchased and the API says so.
To integrate a real processor, subclass PaymentProvider, register it with
register_payment_provider("name", factory) and set PAYMENT_PROVIDER=name.
"""
from abc import ABC, abstractmethod
from collections.abc import Callable

from app.core.config import get_settings
from app.models import PricingPlan, User


class PaymentsNotConfigured(Exception):
    pass


class PaymentProvider(ABC):
    name = "base"
    configured = True

    @abstractmethod
    def create_checkout(self, user: User, plan: PricingPlan, billing_period: str) -> str:
        """Return an https URL the user should be sent to in order to pay."""


class NullPaymentProvider(PaymentProvider):
    name = "none"
    configured = False

    def create_checkout(self, user, plan, billing_period):
        raise PaymentsNotConfigured()


_registry: dict[str, Callable[[], PaymentProvider]] = {"none": NullPaymentProvider}


def register_payment_provider(name: str, factory: Callable[[], PaymentProvider]) -> None:
    _registry[name] = factory


def get_payment_provider() -> PaymentProvider:
    name = get_settings().payment_provider
    if name not in _registry:
        raise PaymentsNotConfigured()
    return _registry[name]()
