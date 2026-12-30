# 构建上下文为仓库根目录（需要引用共享层 shared/）
FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY front-ui/package.json ./front-ui/
COPY back-ui/package.json ./back-ui/
RUN npm ci --workspace back-ui
COPY shared ./shared
COPY back-ui ./back-ui
# 构建时写入前台用户端地址（浏览器访问的 front-ui 地址）
ARG VITE_FRONT_UI_URL=http://localhost:8080
ENV VITE_FRONT_UI_URL=$VITE_FRONT_UI_URL
RUN npm run build --workspace back-ui

FROM nginx:1.27-alpine
COPY back-ui/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/back-ui/dist /usr/share/nginx/html
EXPOSE 80
