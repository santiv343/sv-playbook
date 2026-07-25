# syntax=docker/dockerfile:1
# Frontend dev image (Compose profile `frontend-dev`): runs the Vite dev
# server with its own container-local install so host node_modules (possibly
# built for another OS) never leak into the container.

FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY apps/backend/package.json apps/backend/
COPY apps/frontend/package.json apps/frontend/
COPY packages/contracts/package.json packages/contracts/
RUN npm ci
COPY packages/contracts ./packages/contracts
COPY apps/frontend ./apps/frontend
WORKDIR /app/apps/frontend
EXPOSE 5173
CMD ["npx", "vite", "--host", "0.0.0.0"]
