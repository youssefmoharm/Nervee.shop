FROM node:22-alpine

WORKDIR /app

# Copy package files
COPY package*.json ./

# Install dependencies using corepack or npm directly
RUN corepack enable npm && npm ci

# Copy remaining files
COPY . .

# Build the application
RUN npm run build

# Expose port
EXPOSE 3000

# Start the server
CMD ["npm", "run", "preview", "--", "--host", "0.0.0.0", "--port", "3000"]
