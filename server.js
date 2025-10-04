// server.js (Deployment Ready)

const express = require('express');
const fetch = require('node-fetch');
const sharp = require('sharp');
const { createWorker } = require('tesseract.js'); // PSM might not be needed if using default
const cors = require('cors');
const fs = require('fs'); // Still used for fs.writeFileSync for debugging
const crypto = require('crypto');

const app = express();
// IMPORTANT: For deployment, Render (and similar platforms) will provide the PORT via an environment variable.
// Fallback to 3000 for local development.
const port = process.env.PORT || 3000;

// --- START: Authentication (Modified for Deployment) ---
let currentPassword = ''; // This will be loaded from an environment variable
const validTokens = new Set(); // Stores active session tokens

/**
 * Loads the password from the environment variable.
 * This should be called once when the server starts.
 */
function loadPassword() {
    if (process.env.CAPTCHA_PASSWORD) {
        currentPassword = process.env.CAPTCHA_PASSWORD.trim();
        console.log("Password loaded successfully from environment variable.");
    } else {
        console.error("FATAL: CAPTCHA_PASSWORD environment variable not set.");
        console.error("Please set this variable in your deployment environment (e.g., Render dashboard).");
        process.exit(1); // Exit if the password isn't configured
    }
}

/**
 * Resets all active sessions by clearing the token set.
 * On platforms like Render, a service restart (e.g., after changing the CAPTCHA_PASSWORD env var)
 * will naturally clear this in-memory set.
 */
function resetAllSessions() {
    validTokens.clear();
    console.log("All active sessions have been reset. Users will need to log in again.");
}
// --- END: Authentication ---

let tesseractWorker;
let isTesseractWorkerReady = false;

async function initializeTesseractWorker() {
    console.log("Initializing Tesseract.js worker...");
    try {
        tesseractWorker = await createWorker('eng', 1); // OEM 1 is LSTM only, generally good
        await tesseractWorker.setParameters({
            tessedit_char_whitelist: '0123456789', // Only recognize digits
            tessedit_pageseg_mode: 7, // Treat the image as a single text line
        });
        isTesseractWorkerReady = true;
        console.log("Tesseract.js worker initialized and ready.");
    } catch (error) {
        console.error("Failed to initialize Tesseract.js worker:", error);
        // Potentially retry or exit, depending on desired robustness
        process.exit(1); // Exit if Tesseract can't load, as it's critical
    }
}

app.use(cors()); // Enable Cross-Origin Resource Sharing
app.use(express.json({ limit: '10mb' })); // Middleware to parse JSON bodies, with a 10MB limit for image data

// --- START: Authentication Endpoints ---

/**
 * Endpoint to verify a password and create a new session token.
 */
app.post('/verify-password', (req, res) => {
    const { password } = req.body;
    if (!currentPassword) { // Should not happen if loadPassword ran correctly
        console.error("Server error: currentPassword not loaded.");
        return res.status(500).json({ success: false, error: 'Server configuration error.' });
    }
    if (password && password === currentPassword) {
        const token = crypto.randomBytes(32).toString('hex');
        validTokens.add(token);
        console.log(`Password verified. New token generated. Total active sessions: ${validTokens.size}`);
        res.json({ success: true, token });
    } else {
        console.warn("Invalid password attempt.");
        res.status(401).json({ success: false, error: 'Invalid password.' });
    }
});

/**
 * Endpoint for the extension to periodically check if its token is still valid.
 * This is used by the background script's heartbeat.
 */
app.post('/check-auth', (req, res) => {
    const { token } = req.body;
    if (token && validTokens.has(token)) {
        res.json({ valid: true });
    } else {
        // If token is not provided or not in validTokens, it's considered invalid.
        res.json({ valid: false });
    }
});

/**
 * Middleware to protect routes that require authentication.
 * It checks for a "Bearer" token in the Authorization header.
 */
function authMiddleware(req, res, next) {
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.split(' ')[1]; // Expects "Bearer <token>"

    if (token && validTokens.has(token)) {
        next(); // Token is valid, proceed to the next handler
    } else {
        console.warn(`Unauthorized access attempt to ${req.path} (token: ${token ? 'invalid' : 'missing'})`);
        res.status(401).json({ error: 'Unauthorized. Please log in again.' });
    }
}
// --- END: Authentication Endpoints ---

/**
 * Main endpoint for solving CAPTCHAs.
 * Protected by the authMiddleware.
 */
app.post('/solve-captcha', authMiddleware, async (req, res) => {
    if (!isTesseractWorkerReady) {
        return res.status(503).json({ error: 'Server is still initializing Tesseract. Please try again shortly.' });
    }

    const { imageUrl } = req.body;
    if (!imageUrl) {
        return res.status(400).json({ error: 'imageUrl is required in the request body.' });
    }

    try {
        let imageBuffer;

        // Handle both base64 data URLs and direct HTTP(S) URLs for the image
        if (imageUrl.startsWith('data:image')) {
            const base64Data = imageUrl.split(',')[1];
            if (!base64Data) throw new Error('Invalid base64 image data.');
            imageBuffer = Buffer.from(base64Data, 'base64');
        } else if (imageUrl.startsWith('http')) {
            const imageResponse = await fetch(imageUrl);
            if (!imageResponse.ok) {
                throw new Error(`Failed to fetch image from URL. Status: ${imageResponse.status} ${imageResponse.statusText}`);
            }
            imageBuffer = await imageResponse.buffer();
        } else {
            throw new Error('Invalid imageUrl format. Must be a data URL or HTTP(S) URL.');
        }

        // Image processing with Sharp: resize, grayscale, median filter
        let sharpInstance = sharp(imageBuffer)
            .resize({ width: 120 }) // Upscale for potentially better OCR
            .greyscale()
            .median(3); // Median filter for noise reduction

        // Analyze brightness in the center Region of Interest (ROI) to determine if numbers are lighter than background
        const { data: rawPixelData, info } = await sharpInstance.raw().toBuffer({ resolveWithObject: true });
        const { width, height } = info;

        const roiStartX = Math.floor(width * 0.25);
        const roiEndX = Math.floor(width * 0.75);
        const roiStartY = Math.floor(height * 0.25);
        const roiEndY = Math.floor(height * 0.75);

        let roiSum = 0;
        let roiCount = 0;
        for (let y = roiStartY; y < roiEndY; y++) {
            for (let x = roiStartX; x < roiEndX; x++) {
                // Assuming 1 channel (grayscale)
                roiSum += rawPixelData[y * width + x];
                roiCount++;
            }
        }

        const avgROIGray = roiCount > 0 ? roiSum / roiCount : 128; // Default to mid-gray if ROI is empty
        const brightnessThreshold = 135; // Threshold to decide if numbers are light or dark
        const numbersAreLighter = avgROIGray > brightnessThreshold;

        // Re-initialize sharpInstance with the raw pixel data for further processing
        sharpInstance = sharp(rawPixelData, {
            raw: { width, height, channels: 1 } // Grayscale, 1 channel
        });

        let finalImageBuffer;
        const otsuThresholdValue = otsuLike(rawPixelData); // Calculate Otsu-like threshold

        if (numbersAreLighter) {
            // If numbers are lighter than the background, invert before thresholding
            // This makes light numbers black, suitable for standard thresholding
            finalImageBuffer = await sharpInstance
                .negate() // Invert colors
                .threshold(otsuThresholdValue) // Apply threshold
                .toFormat('png')
                .toBuffer();
        } else {
            // If numbers are darker, apply threshold directly
            finalImageBuffer = await sharpInstance
                .threshold(otsuThresholdValue)
                .toFormat('png')
                .toBuffer();
        }

        // Optional: Save the processed image for debugging
        // fs.writeFileSync('debug_processed.png', finalImageBuffer);

        // Perform OCR with Tesseract
        const { data: { text } } = await tesseractWorker.recognize(finalImageBuffer);
        const cleanedText = text.replace(/[\s\D]/g, ''); // Remove non-digits and whitespace

        console.log(`CAPTCHA processing: Raw Tesseract text: "${text.trim()}", Cleaned text: "${cleanedText}"`);
        res.json({ text: cleanedText });

    } catch (error) {
        console.error("Error during CAPTCHA processing:", error.message, error.stack);
        res.status(500).json({ error: 'Failed to process the CAPTCHA image on the server.' });
    }
});

// Simple Otsu-like threshold calculation function
function otsuLike(grayData) {
    const hist = new Array(256).fill(0);
    for (let i = 0; i < grayData.length; i++) {
        hist[grayData[i]]++;
    }

    let sum = 0;
    for (let t = 0; t < 256; t++) sum += t * hist[t];

    let sumB = 0, wB = 0, wF = 0, varMax = 0, threshold = 128; // Default threshold
    const total = grayData.length;
    if (total === 0) return threshold; // Return default if no data

    for (let t = 0; t < 256; t++) {
        wB += hist[t];
        if (wB === 0) continue;
        wF = total - wB;
        if (wF === 0) break;
        sumB += t * hist[t];
        const mB = sumB / wB;
        const mF = (sum - sumB) / wF;
        const betweenVar = wB * wF * (mB - mF) ** 2;
        if (betweenVar > varMax) {
            varMax = betweenVar;
            threshold = t;
        }
    }
    return threshold;
}

// Start the server
app.listen(port, async () => {
    console.log(`CAPTCHA solver server listening on port ${port}`);
    loadPassword(); // Load the password from environment variable first
    await initializeTesseractWorker(); // Then initialize Tesseract
    // Note: resetAllSessions() is not called here on startup.
    // A fresh deployment or restart will naturally clear the in-memory `validTokens` set.
});
