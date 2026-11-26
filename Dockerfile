# Single-container build: FastAPI serves the API and the static frontend.
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app/backend
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/ /app/backend/
COPY frontend/ /app/frontend/
RUN useradd --create-home app && mkdir /data && chown app /data
USER app
ENV DATABASE_URL=sqlite:////data/app.db FRONTEND_DIR=/app/frontend APP_ENV=production
EXPOSE 8000
# Apply migrations, create the admin from ADMIN_EMAIL/ADMIN_PASSWORD if provided (idempotent), then serve.
CMD ["sh", "-c", "alembic upgrade head && (python -m app.core.create_admin || true) && exec uvicorn app.main:app --host 0.0.0.0 --port 8000"]
