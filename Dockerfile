# Lithophun in a container: builds the site from these files and serves it on
# port 8080.
#
#   docker build -t lithophun .
#   docker run --rm -p 127.0.0.1:8080:8080 lithophun
#
# then open http://localhost:8080/. `docker build --target test .` builds the
# test stage, which runs every test.
#
# One base image, named by its tag and pinned by its digest (SR-21; listed in
# vendor/PACKAGES.md). Every step after it runs with networking off (SR-23):
# the packages come from vendor/, as the build command installs them.

FROM node:22.23.1-alpine3.24@sha256:16e22a550f3863206a3f701448c45f7912c6896a62de43add43bb9c86130c3e2 AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc tsconfig.json LICENSE NOTICE ./
COPY vendor/ vendor/
COPY tools/ tools/
COPY types/ types/
COPY src/ src/
COPY web/ web/
COPY library/ library/
COPY test/ test/
COPY inputs/ inputs/
# SR-22: the stored packages installed offline with scripts ignored, the code
# compiled and the site assembled, as the build command does, without the tests.
RUN --network=none node tools/build-site.mjs --no-tests

# SR-26: every test. Without Python, the read-back tests are skipped and say why.
# The tests also read the read-me and this file, which the build stage leaves out.
FROM build AS test
COPY README.md Dockerfile ./
RUN --network=none node --test "build/test/**/*.test.js"

# The image: the base image, the site, and what the local server and the Node
# command need to run. No compiler, no tests, no sources.
FROM node:22.23.1-alpine3.24@sha256:16e22a550f3863206a3f701448c45f7912c6896a62de43add43bb9c86130c3e2
WORKDIR /app
COPY --from=build /app/package.json /app/LICENSE /app/NOTICE ./
COPY --from=build /app/site/ site/
COPY --from=build /app/tools/serve.mjs /app/tools/site-files.mjs tools/
COPY --from=build /app/build/src/ build/src/
COPY --from=build /app/node_modules/manifold-3d/ node_modules/manifold-3d/
USER node
EXPOSE 8080
# SR-24: the site on port 8080, on all of the container's own addresses, so
# that `docker run -p` can reach it.
CMD ["node", "tools/serve.mjs", "8080", "site", "--host", "0.0.0.0"]
