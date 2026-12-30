# 构建上下文为仓库根目录（需要引用共享层 shared/）
FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY front-ui/package.json ./front-ui/
COPY back-ui/package.json ./back-ui/
RUN npm ci --workspace front-ui
COPY shared ./shared
COPY front-ui ./front-ui
# 构建时写入后台管理端地址（浏览器访问的 back-ui 地址）
ARG VITE_BACK_UI_URL=http://localhost:8081
ENV VITE_BACK_UI_URL=$VITE_BACK_UI_URL
RUN npm run build --workspace front-ui

FROM nginx:1.27-alpine
COPY front-ui/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/front-ui/dist /usr/share/nginx/html
EXPOSE 80
