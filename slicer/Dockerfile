# OrcaSlicer and OpenSCAD run here with no network: they only read uploaded models and write meshes and G-code.
FROM ubuntu:24.04 AS fetch
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/*
ARG ORCA=2.5.4
ARG ORCA_SHA256=aea86c5739040cec064a9e39b60ed3ac2eaa9e8955d2f5a72a2dc021cb91f594
WORKDIR /opt
RUN curl -fsSL -o orca.AppImage https://github.com/OrcaSlicer/OrcaSlicer/releases/download/v${ORCA}/OrcaSlicer_Linux_AppImage_Ubuntu2404_V${ORCA}.AppImage \
 && echo "${ORCA_SHA256}  orca.AppImage" | sha256sum -c - \
 && chmod +x orca.AppImage && ./orca.AppImage --appimage-extract >/dev/null && mv squashfs-root orca && rm orca.AppImage && chmod -R a+rX orca
ARG OPENSCAD=2026.11-RC1
ARG OPENSCAD_SHA256=da0af79fc39b76f6e754c91b9a361d2b91658ea5af4d938e23e060368ec929e3
RUN curl -fsSL -o openscad.AppImage https://github.com/openscad/openscad/releases/download/openscad-${OPENSCAD}/OpenSCAD-${OPENSCAD}-x86_64.AppImage \
 && echo "${OPENSCAD_SHA256}  openscad.AppImage" | sha256sum -c - \
 && chmod +x openscad.AppImage && ./openscad.AppImage --appimage-extract >/dev/null && mv squashfs-root openscad && rm openscad.AppImage && chmod -R a+rX openscad
# Thai fonts from Google Fonts (Open Font License), for text in parametric models.
ARG FONTS=d50d12f162efc7bde4ce60f64b03949c56c9f317
COPY fonts.sha256 /opt/
RUN mkdir fonts && cd fonts && cut -c67- ../fonts.sha256 | xargs -P 8 -I{} sh -c 'mkdir -p $(dirname {}) && curl -fsSL -o {} https://raw.githubusercontent.com/google/fonts/'${FONTS}'/ofl/{}' \
 && sha256sum --quiet -c ../fonts.sha256 && chmod -R a+rX .
# Solid geometry for the modelling tools: Manifold (Apache 2.0) and fast-simplification (MIT).
COPY wheels.sha256 /opt/
RUN apt-get update && apt-get install -y --no-install-recommends python3-pip && mkdir wheels python && cd wheels \
 && python3 -m pip download --no-cache-dir --no-deps --only-binary=:all: --require-hashes -r ../wheels.sha256 \
 && python3 -m pip install --no-cache-dir --no-deps --no-index --no-compile --break-system-packages --target ../python *.whl && chmod -R a+rX ../python

FROM ubuntu:24.04 AS build
RUN apt-get update && apt-get install -y --no-install-recommends g++ libocct-data-exchange-dev libocct-modeling-algorithms-dev && rm -rf /var/lib/apt/lists/*
COPY step2stl.cpp /src/
RUN g++ -O2 -std=c++17 -I/usr/include/opencascade /src/step2stl.cpp -o /src/step2stl \
    -lTKSTEP -lTKSTEPBase -lTKSTEPAttr -lTKSTEP209 -lTKXSBase -lTKMesh -lTKShHealing -lTKTopAlgo -lTKBRep -lTKGeomBase -lTKGeomAlgo -lTKG3d -lTKG2d -lTKMath -lTKernel

FROM ubuntu:24.04
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 HOME=/tmp XDG_RUNTIME_DIR=/tmp
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-numpy python3-pil xvfb xauth \
    libgtk-3-0t64 libwebkit2gtk-4.1-0 libglu1-mesa libegl1 libgl1 libgl1-mesa-dri libosmesa6 libgstreamer1.0-0 libgstreamer-plugins-base1.0-0 \
    libsecret-1-0 libsm6 libxxf86vm1 libspdlog1.12 libocct-data-exchange-7.6t64 fonts-dejavu-core fonts-liberation fonts-noto-core locales \
 && locale-gen en_US.UTF-8 && rm -rf /var/lib/apt/lists/*
COPY --from=fetch /opt/orca /opt/orca
COPY --from=fetch /opt/openscad /opt/openscad
COPY --from=fetch /opt/fonts /usr/share/fonts/truetype/print-center
RUN fc-cache -f
COPY --from=build /src/step2stl /usr/local/bin/step2stl
COPY --from=fetch /opt/python /usr/local/lib/python3.12/dist-packages
WORKDIR /app
COPY worker.py scad.py solids.py meshes.py toolpaths.py presets.json.gz ./
USER 1000:1000
CMD ["python3", "worker.py"]
