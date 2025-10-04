# BLS OCR Server - Deployment Instructions

## 🚀 Quick Deploy to Render (5 Minutes)

### Step 1: Create GitHub Repository

1. Go to **https://github.com** and log in
2. Click **"New"** button (top left, green button)
3. Repository name: `bls-ocr-server`
4. Make it **Public**
5. Click **"Create repository"**
6. **LEAVE THE PAGE OPEN** - you'll need it in Step 2

### Step 2: Upload Code to GitHub

Open a NEW terminal in the `ocr-server` folder and run these commands ONE BY ONE:

```bash
git init
git add .
git commit -m "Initial commit"
git branch -M main
```

Then, copy the commands from your GitHub page that look like:
```bash
git remote add origin https://github.com/YOUR_USERNAME/bls-ocr-server.git
git push -u origin main
```

### Step 3: Deploy on Render

1. Go to **https://render.com**
2. Click **"Get Started for Free"**
3. Sign up with GitHub (click "Sign up with GitHub")
4. After signing in, click **"New +"** → **"Web Service"**
5. Click **"Connect a repository"** → Select `bls-ocr-server`
6. Fill in:
   - **Name**: `bls-ocr-server` (or any name you like)
   - **Environment**: Select **"Node"**
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Instance Type**: Select **"Free"** ⚠️ IMPORTANT!

7. Scroll down to **"Environment Variables"**
8. Click **"Add Environment Variable"**:
   - **Key**: `CAPTCHA_PASSWORD`
   - **Value**: Type a strong password (e.g., `MySecure2024Password!`)
   - ⚠️ **WRITE DOWN THIS PASSWORD!** You'll need it later!

9. Click **"Create Web Service"**

10. Wait 5-10 minutes (Render will show "Deploying...")

11. When done, you'll see your URL at the top:
    ```
    https://bls-ocr-server-xxxxx.onrender.com
    ```
    **COPY THIS URL!**

### Step 4: Configure Your Bot

1. Go back to your bot folder
2. Open `.env` file
3. Add these lines:

```env
OCR_SERVER_URL=https://bls-ocr-server-xxxxx.onrender.com
OCR_SERVER_PASSWORD=MySecure2024Password!
```

(Replace with YOUR actual URL and password)

### Step 5: Test!

Run your bot:
```bash
node index.js
```

You should see:
```
🌐 Using Server-based OCR solver (FREE!)...
🔐 Authenticating with OCR server...
✅ Authenticated with OCR server
```

## ✅ You're Done!

Your FREE OCR server is now deployed and your bot will use it automatically!
