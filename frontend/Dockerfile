FROM node:20-alpine AS build

WORKDIR /app

COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi

COPY . .
ARG VITE_API_BASE_URL=http://localhost:8000
ARG VITE_AMAP_KEY=
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
ENV VITE_AMAP_KEY=${VITE_AMAP_KEY}
RUN npm run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
