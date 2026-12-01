# Owner: API Platform team.
# DriveLink API gateway: Kong Gateway OSS 3.9, DB-less. The config comes from kong.template.yml
# and the environment variables (see README.md).
FROM kong:3.9

COPY --chown=kong:kong render.lua kong.template.yml docker-entrypoint.sh /opt/drivelink-gateway/

ENV KONG_DATABASE=off \
    KONG_DECLARATIVE_CONFIG=/tmp/kong.yml \
    KONG_PROXY_LISTEN="0.0.0.0:8000" \
    KONG_ADMIN_LISTEN="127.0.0.1:8001" \
    KONG_ADMIN_GUI_LISTEN=off \
    KONG_STATUS_LISTEN="0.0.0.0:8100" \
    KONG_PROXY_ACCESS_LOG=/dev/stdout \
    KONG_PROXY_ERROR_LOG=/dev/stderr \
    KONG_ADMIN_ACCESS_LOG=/dev/stdout \
    KONG_ADMIN_ERROR_LOG=/dev/stderr \
    KONG_TRUSTED_IPS="127.0.0.0/8,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16" \
    KONG_REAL_IP_HEADER=X-Forwarded-For \
    KONG_REAL_IP_RECURSIVE=on \
    KONG_UNTRUSTED_LUA=sandbox \
    KONG_NGINX_WORKER_PROCESSES=2 \
    KONG_DNS_VALID_TTL=5 \
    GATEWAY_MODE=services

USER root
# routes.d: the gateway fragments of the add-on demos (demos/<id>/gateway.yml), mounted by their compose files.
RUN chmod 0755 /opt/drivelink-gateway/docker-entrypoint.sh && mkdir -p /opt/drivelink-gateway/routes.d
USER kong

EXPOSE 8000 8100
HEALTHCHECK --interval=5s --timeout=3s --start-period=10s --retries=12 CMD ["kong", "health"]
ENTRYPOINT ["/opt/drivelink-gateway/docker-entrypoint.sh"]
CMD ["kong", "docker-start"]
