.PHONY: start restart stop check-public-ip

COMPOSE := docker compose --profile public
export TWIN_TAILSCALE_IP ?= $(shell tailscale ip -4 2>/dev/null | head -n 1)

check-public-ip:
	@test -n "$$TWIN_TAILSCALE_IP" || { echo "Tailscale is not running; start it or set TWIN_TAILSCALE_IP before starting the public proxy."; exit 1; }

# Build before recreating changed services; stopped services are also started.
start restart: check-public-ip
	$(COMPOSE) up -d --build --remove-orphans

# Stop all services without removing containers or stored data.
stop:
	$(COMPOSE) stop
