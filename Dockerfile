FROM node:22-bookworm-slim AS build
WORKDIR /opt/lucid
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm test && npm prune --omit=dev
FROM node:22-bookworm-slim
# The runtime needs only node: patch the base and drop the bundled npm.
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/* /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /opt/yarn*
WORKDIR /opt/lucid
COPY --from=build /opt/lucid/node_modules node_modules
COPY --from=build /opt/lucid/dist dist
COPY --from=build /opt/lucid/public public
COPY data data
ENV HOST=0.0.0.0
USER node
EXPOSE 3000
CMD ["node","dist/main.js"]
