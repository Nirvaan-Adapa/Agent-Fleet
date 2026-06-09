# Optional: containerized backend (alternative to the Render blueprint).
FROM node:22-alpine
WORKDIR /app

# Install deps (tsx is a devDependency, so install everything).
COPY package.json package-lock.json ./
RUN npm ci

# App source (see .dockerignore for what's excluded).
COPY . .

ENV PORT=3001
EXPOSE 3001
CMD ["npm", "run", "serve"]
