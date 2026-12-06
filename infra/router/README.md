# Road router (Valhalla)

Taxis and trucks drive real roads. The API server asks this Valhalla for the
route (`apps/server/src/game/router.ts`), stores it on the entity, and clients
move the car along it. Planes still fly great-circle arcs.

When `ROUTER_URL` isn't set on the API, or the router is down or finds no road,
trips fall back to a straight line, so the game keeps working without it.

## First setup

From the repo root, with `flyctl` signed in:

```sh
fly apps create packagegame-router
fly volumes create valhalla_data -a packagegame-router -r arn -s 25 -y
# Private IP only, so it isn't reachable from the internet.
fly ips allocate-v6 --private -a packagegame-router
fly deploy -c infra/router/fly.toml --ha=false --detach

# The first start downloads ~5 GB of OSM data and builds the tiles. Do that on
# a bigger machine, then shrink it back once `/status` answers:
fly machine update <id> -a packagegame-router --vm-size performance-2x --vm-memory 8192 -y
fly logs -a packagegame-router          # wait for "Starting valhalla_service"
fly machine update <id> -a packagegame-router --vm-size shared-cpu-1x --vm-memory 1024 -y

# Point the API at it.
fly secrets set ROUTER_URL=http://packagegame-router.flycast:8002 -a packagegame-api
```

## Updating the road data

OSM changes slowly; refresh every few months. Set `force_rebuild = "True"` in
`fly.toml`, deploy on the bigger machine as above, then set it back.

## Adding a region

Add its Geofabrik `.osm.pbf` URL to `tile_urls` and rebuild as above.
