FROM python:3.12-slim
RUN pip install --no-cache-dir paho-mqtt==2.1.0 Pillow==11.3.0
WORKDIR /app
COPY simulator.py .
CMD ["python", "-u", "simulator.py"]
