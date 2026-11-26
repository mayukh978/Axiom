from datetime import datetime
from typing import Annotated

from pydantic import AfterValidator

from app.utils.timeutil import as_utc

# SQLite returns naive datetimes; this makes every API timestamp explicit UTC ("...Z").
UtcDatetime = Annotated[datetime, AfterValidator(as_utc)]
