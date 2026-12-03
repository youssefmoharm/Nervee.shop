#!/bin/bash
set -e
echo "Starting build..."
echo "Node version: $(node --version)"
echo "npm version: $(npm --version)"
echo "PATH: $PATH"
which npm

# Use the globally installed npm
if command -v npm &> /dev/null; then
    echo "Found npm, proceeding with build"
    npm ci
    npm run build
else
    echo "ERROR: npm not found in PATH"
    exit 1
fi
