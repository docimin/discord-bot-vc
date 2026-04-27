FROM oven/bun:1-alpine

WORKDIR /app

COPY package.json bun.lock* bun.lockb* ./
RUN bun install --production

COPY . .

USER bun
CMD ["bun", "run", "index.js"]
