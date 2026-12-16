FROM python:3.13-slim
RUN apt-get update && apt-get install --no-install-recommends -y poppler-utils tesseract-ocr tesseract-ocr-eng && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir pypdf==6.21.4 pycryptodome==4.8.0
WORKDIR /opt/finora-statement
COPY services/ai/app/statement/worker.py services/ai/app/statement/socket_worker.py ./
USER 1000:1000
CMD ["python", "-I", "socket_worker.py"]
