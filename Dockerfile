# =============================================================================
# Nervbox Docker Multi-Stage Build
# =============================================================================
# Build Context: Parent directory containing nervbox/
#
# Stage 1: Build .NET Backend
# Stage 2: Build nervbox-player (Angular 22, includes the mixer device)
# Stage 3: Runtime Image
#
# Not part of the image, mount them read-only:
#   mixer samples (../instruments) at /app/wwwroot/instruments
#   HTML games   (../minigames)   at /app/wwwroot/minigames
# Behind a reverse proxy set AppSettings__TrustedProxies__0 to its IP address (real client IPs).
# =============================================================================

# -----------------------------------------------------------------------------
# Stage 1: .NET Backend Build
# -----------------------------------------------------------------------------
FROM mcr.microsoft.com/dotnet/sdk:11.0 AS backend-build
WORKDIR /src

# Copy project file and restore dependencies (path relative to parent context)
COPY nervbox/NervboxDeamon/NervboxDeamon.csproj NervboxDeamon/
RUN dotnet restore NervboxDeamon/NervboxDeamon.csproj

# Copy source and build
COPY nervbox/NervboxDeamon/ NervboxDeamon/
WORKDIR /src/NervboxDeamon
# commit shown in the version tooltip (no .git in the build context)
ARG GIT_SHA=
RUN dotnet publish -c Release -o /app/publish --no-restore -p:SourceRevisionId=$GIT_SHA

# -----------------------------------------------------------------------------
# Stage 2: nervbox-player Build (Angular 22)
# -----------------------------------------------------------------------------
FROM node:24-alpine AS player-build
WORKDIR /app

# Copy package files and install dependencies
COPY nervbox/nervbox-player/package*.json ./
RUN npm ci --legacy-peer-deps

# Copy source and create secrets from example (for Docker build)
COPY nervbox/nervbox-player/ ./
RUN cp src/environments/secrets.example.ts src/environments/secrets.ts
RUN npm run build -- --configuration production

# -----------------------------------------------------------------------------
# Stage 3: Runtime Image
# -----------------------------------------------------------------------------
FROM mcr.microsoft.com/dotnet/aspnet:11.0-alpine AS runtime

# Install required packages
RUN apk add --no-cache \
    icu-libs \
    mpg123 \
    tzdata

# Set environment
ENV ASPNETCORE_ENVIRONMENT=Docker \
    DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=false \
    TZ=Europe/Berlin

WORKDIR /app

# Copy backend
COPY --from=backend-build /app/publish .

# Copy player to wwwroot
COPY --from=player-build /app/dist/nervbox-player/browser ./wwwroot/

# Create data directories (all under /data for easy volume mounting)
RUN mkdir -p /data/sounds /data/avatars /data/logs

# Expose port
EXPOSE 8080

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
    CMD wget --no-verbose --tries=1 --spider http://127.0.0.1:8080/api/sound || exit 1

# Start application
ENTRYPOINT ["dotnet", "NervboxDeamon.dll"]
