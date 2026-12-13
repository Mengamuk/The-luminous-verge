FROM node:22-alpine
WORKDIR /app
COPY . .
ENV PORT=8080 LV_SAVE_FILE=/data/world.json
VOLUME /data
EXPOSE 8080
CMD ["node", "src/server.js"]
