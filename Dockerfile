# Single web service: build the React frontend, then serve it from FastAPI.
FROM node:20-bookworm-slim AS web
WORKDIR /web
COPY frontend/package.json ./
COPY frontend/yarn.loc[k] ./
RUN yarn install --network-timeout 600000
COPY frontend/ ./
ARG REACT_APP_BACKEND_URL=""
ENV REACT_APP_BACKEND_URL=$REACT_APP_BACKEND_URL
RUN yarn build

FROM python:3.11-slim
WORKDIR /srv
ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
COPY backend/requirements.txt ./backend/requirements.txt
RUN pip install -r backend/requirements.txt
COPY backend/ ./backend/
COPY --from=web /web/build ./frontend/build
ENV FRONTEND_BUILD_DIR=/srv/frontend/build
WORKDIR /srv/backend
CMD uvicorn server:app --host 0.0.0.0 --port ${PORT:-8001}
