# HomeDT push relay. Used by hub/dev/docker-compose.yml and as a Home Assistant OS local add-on.
FROM python:3.13-slim
RUN pip install --no-cache-dir "httpx[http2]==0.28.1" "PyJWT[crypto]==2.10.1"
COPY relay.py /relay.py
EXPOSE 8080
CMD ["python", "-u", "/relay.py"]
