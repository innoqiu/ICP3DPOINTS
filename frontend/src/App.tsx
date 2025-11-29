import React, { useState, useEffect, useRef } from 'react';
import { backend } from '../../src/declarations/backend';
import './App.css';

interface ImageInfo {
  id: bigint;
  name: string;
  content_type: string;
  description: string;
  has_audio: boolean;
}

// --- Visualizer Modal Component ---
interface VisualizerModalProps {
  image: ImageInfo;
  onClose: () => void;
  getImageUrl: (id: bigint) => string;
  getAudioUrl: (id: bigint) => string;
}

interface Particle {
  x: number;      // Original 3D X
  y: number;      // Original 3D Y
  z: number;      // Original 3D Z (calculated from brightness)
  color: string;  // Pixel color
  baseZ: number;  // Resting Z position
}

const VisualizerModal: React.FC<VisualizerModalProps> = ({ image, onClose, getImageUrl, getAudioUrl }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const requestRef = useRef<number>();
  const analyserRef = useRef<AnalyserNode>();
  const dataArrayRef = useRef<Uint8Array>();
  const particlesRef = useRef<Particle[]>([]);

  // Animation state
  const rotationRef = useRef({ x: 0, y: 0 });

  // 1. Load Image and Create 3D Point Cloud
  useEffect(() => {
    const img = new Image();
    img.crossOrigin = "Anonymous";
    img.src = getImageUrl(image.id);

    img.onload = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      // Canvas sizing
      canvas.width = window.innerWidth * 0.8;
      canvas.height = window.innerHeight * 0.6;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Draw small version of image to sample data efficiently
      const sampleScale = 0.15; // Lower scale = fewer points = faster performance
      const w = img.width * sampleScale;
      const h = img.height * sampleScale;

      // Temporary canvas for sampling
      const tempCanvas = document.createElement('canvas');
      tempCanvas.width = w;
      tempCanvas.height = h;
      const tempCtx = tempCanvas.getContext('2d');
      if (!tempCtx) return;

      tempCtx.drawImage(img, 0, 0, w, h);
      const imageData = tempCtx.getImageData(0, 0, w, h);
      const data = imageData.data;

      const particles: Particle[] = [];
      const gap = 2; // Skip pixels for sparsity if needed

      // Center the grid
      const centerX = w / 2;
      const centerY = h / 2;

      for (let y = 0; y < h; y += gap) {
        for (let x = 0; x < w; x += gap) {
          const index = (y * w + x) * 4;
          const alpha = data[index + 3];

          if (alpha > 128) {
            const r = data[index];
            const g = data[index + 1];
            const b = data[index + 2];

            // Calculate brightness to determine Z depth
            // Brighter pixels will be "closer" (higher Z)
            const brightness = (r + g + b) / 3;
            const zDepth = (brightness / 255) * 50; // Depth multiplier

            particles.push({
              // Spread points out to fill canvas better
              x: (x - centerX) * 4,
              y: (y - centerY) * 4,
              z: zDepth,
              baseZ: zDepth,
              color: `rgb(${r},${g},${b})`
            });
          }
        }
      }
      particlesRef.current = particles;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      drawFrame();
    };
  }, [image.id]);

  // 2. Setup Audio Context
  const setupAudioContext = () => {
    if (!audioRef.current || analyserRef.current) return;

    const AudioContext = window.AudioContext || (window as any).webkitAudioContext;
    const audioCtx = new AudioContext();
    const analyser = audioCtx.createAnalyser();

    const source = audioCtx.createMediaElementSource(audioRef.current);
    source.connect(analyser);
    analyser.connect(audioCtx.destination);

    analyser.fftSize = 256;
    const bufferLength = analyser.frequencyBinCount;
    // Fix type mismatch by creating standard Uint8Array
    const dataArray = new Uint8Array(bufferLength);

    analyserRef.current = analyser;
    dataArrayRef.current = dataArray;
  };

  // 3. 3D Animation Loop
  const drawFrame = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    // Clear with slight fade effect for trails (optional, using clearRect for crisp dots)
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Center of screen
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    const fov = 300; // Field of view / Focal length

    // Audio Processing
    let bass = 0;
    let mid = 0;
    let high = 0;

    if (analyserRef.current && dataArrayRef.current) {
      // Cast to any to satisfy TypeScript if environment types are mismatched
      analyserRef.current.getByteFrequencyData(dataArrayRef.current as any);

      const data = dataArrayRef.current;
      const len = data.length;

      // Simple frequency banding
      const lowerBound = Math.floor(len * 0.1);
      const midBound = Math.floor(len * 0.5);

      // Bass (Lower frequencies)
      for (let i = 0; i < lowerBound; i++) bass += data[i];
      bass /= lowerBound;

      // Mids
      for (let i = lowerBound; i < midBound; i++) mid += data[i];
      mid /= (midBound - lowerBound);

      // Highs
      for (let i = midBound; i < len; i++) high += data[i];
      high /= (len - midBound);
    }

    // Auto-rotate slowly
    rotationRef.current.y += 0.005;
    // Add extra rotation kick on bass hits
    if (bass > 150) rotationRef.current.y += 0.01;

    const cosY = Math.cos(rotationRef.current.y);
    const sinY = Math.sin(rotationRef.current.y);

    const particles = particlesRef.current;

    // Sort particles by Z so closer ones are drawn last (Painter's Algorithm)
    // This is computationally expensive, we can skip for performance or do it every N frames
    // For this demo, we'll draw directly for speed.

    particles.forEach((p) => {
      // 1. Audio Vibration
      // Modulate Z based on bass and original Z (brightness)
      const vibration = (bass / 255) * 40;
      // Add noise/scatter on high frequencies
      const scatter = (high / 255) * (Math.random() - 0.5) * 5;

      const currentZ = p.baseZ + vibration + scatter;

      // 2. 3D Rotation (around Y axis)
      // x' = x*cos - z*sin
      // z' = z*cos + x*sin
      const rotatedX = p.x * cosY - currentZ * sinY;
      const rotatedZ = currentZ * cosY + p.x * sinY;

      // 3. Perspective Projection
      // The camera is at z = -fov. We move points back so they are in front of camera.
      const depth = fov + rotatedZ + 200; // +200 pushes the whole object back

      // Protect against division by zero or objects behind camera
      if (depth < 1) return;

      const scale = fov / depth;
      const screenX = rotatedX * scale + cx;
      const screenY = p.y * scale + cy;

      // 4. Drawing
      const size = Math.max(0.5, scale * 2.5); // Points scale with depth

      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(screenX, screenY, size, 0, Math.PI * 2);
      ctx.fill();
    });

    requestRef.current = requestAnimationFrame(drawFrame);
  };

  useEffect(() => {
    return () => {
      if (requestRef.current) cancelAnimationFrame(requestRef.current);
    };
  }, []);

  const handlePlay = () => {
    setupAudioContext();
    if (!requestRef.current) drawFrame();
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content" onClick={e => e.stopPropagation()}>
        <button className="close-button" onClick={onClose}>×</button>
        <h2>{image.name}</h2>

        <div className="visualizer-container">
          <canvas ref={canvasRef} className="visualizer-canvas" />
        </div>

        {image.has_audio ? (
          <div className="modal-audio-controls">
            <p>🎵 Playing Audio Visualizer 🎵</p>
            <audio
              ref={audioRef}
              controls
              src={getAudioUrl(image.id)}
              onPlay={handlePlay}
              crossOrigin="anonymous"
            />
          </div>
        ) : (
          <p>No audio available for 3D visualization.</p>
        )}
        <p className="modal-description">{image.description}</p>
      </div>
    </div>
  );
};

// --- Main App Component ---

function App() {
  const [images, setImages] = useState<ImageInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState('');
  const [selectedImage, setSelectedImage] = useState<ImageInfo | null>(null);

  const [imageFile, setImageFile] = useState<File | null>(null);
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [description, setDescription] = useState('');

  useEffect(() => {
    loadImages();
  }, []);

  const loadImages = async () => {
    try {
      setLoading(true);
      const imageList = await backend.list_images();
      setImages(imageList);
    } catch (error) {
      console.error('Error loading images:', error);
      setUploadStatus('Error loading images');
    } finally {
      setLoading(false);
    }
  };

  const getBackendUrl = (pathPrefix: string, id: bigint) => {
    const canisterId = import.meta.env.CANISTER_ID_BACKEND;
    const network = import.meta.env.DFX_NETWORK;
    let urlSuffix = (network === 'ic' || network === 'playground' || network === 'mainnet') ? "icp0.io" : "localhost:4943";
    return `http://${canisterId}.${urlSuffix}/${pathPrefix}/${id}`;
  };

  const getImageUrl = (id: bigint) => getBackendUrl('image', id);
  const getAudioUrl = (id: bigint) => getBackendUrl('audio', id);

  const handleImageChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) setImageFile(file);
  };

  const handleAudioChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) setAudioFile(file);
  };

  const handleDescriptionChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setDescription(event.target.value);
  };

  const getMimeType = (file: File) => {
    if (file.type && file.type !== "") return file.type;
    const ext = file.name.split('.').pop()?.toLowerCase();
    if (ext === 'mp3') return 'audio/mpeg';
    if (ext === 'wav') return 'audio/wav';
    if (ext === 'm4a') return 'audio/mp4';
    if (ext === 'ogg') return 'audio/ogg';
    if (ext === 'webm') return 'audio/webm';
    return 'application/octet-stream';
  };

  const handleSubmit = async () => {
    if (!imageFile) {
      setUploadStatus('Please select an image file');
      return;
    }

    if (!imageFile.type.startsWith('image/')) {
      setUploadStatus('File must be an image');
      return;
    }

    setUploading(true);
    setUploadStatus('Uploading...');

    try {
      const imageArrayBuffer = await imageFile.arrayBuffer();
      const imageUint8Array = new Uint8Array(imageArrayBuffer as ArrayBuffer);

      let audioUint8Array = new Uint8Array();
      let audioType = "";

      if (audioFile) {
        const audioArrayBuffer = await audioFile.arrayBuffer();
        audioUint8Array = new Uint8Array(audioArrayBuffer as ArrayBuffer);
        audioType = getMimeType(audioFile);
      }

      const imageId = await backend.upload_image(
        imageFile.name,
        imageFile.type,
        imageUint8Array,
        description,
        audioType,
        audioUint8Array
      );

      setUploadStatus(`Upload successful! ID: ${imageId}`);
      await loadImages();

      setImageFile(null);
      setAudioFile(null);
      setDescription('');

      const inputs = document.querySelectorAll('input[type="file"]') as NodeListOf<HTMLInputElement>;
      inputs.forEach(input => input.value = '');

    } catch (error) {
      console.error('Error uploading:', error);
      setUploadStatus('Error uploading data');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="app">
      <div className="container">
        <h1>📸 Photo & Voice Gallery</h1>

        <div className="upload-section">
          <h2>Upload New Entry</h2>
          <div className="upload-form">
            <div className="form-group">
              <label>Select Image:</label>
              <input type="file" accept="image/*" onChange={handleImageChange} disabled={uploading} className="file-input" />
            </div>

            <div className="form-group">
              <label>Select Voice Memo (optional):</label>
              <input type="file" accept="audio/*" onChange={handleAudioChange} disabled={uploading} className="file-input" />
            </div>

            <div className="form-group">
              <label>Description:</label>
              <input
                type="text"
                value={description}
                onChange={handleDescriptionChange}
                placeholder="Enter a description..."
                disabled={uploading}
                className="text-input"
                style={{ padding: '10px', borderRadius: '5px', border: '1px solid #ccc', width: '100%' }}
              />
            </div>

            <button
              onClick={handleSubmit}
              disabled={uploading || !imageFile}
              className="upload-button"
              style={{ padding: '10px 20px', background: '#007bff', color: 'white', border: 'none', borderRadius: '5px', cursor: 'pointer', marginTop: '10px' }}
            >
              {uploading ? 'Uploading...' : 'Upload Entry'}
            </button>

            {uploadStatus && (
              <div className={`status ${uploadStatus.includes('Error') ? 'error' : 'success'}`}>
                {uploadStatus}
              </div>
            )}
          </div>
        </div>

        <div className="gallery-section">
          <h2>Gallery</h2>
          {loading ? (
            <div className="loading">Loading entries...</div>
          ) : images.length === 0 ? (
            <div className="no-images">No entries yet. Upload your first one above!</div>
          ) : (
            <div className="gallery">
              {images.map((image) => (
                <div key={image.id.toString()} className="image-card" onClick={() => setSelectedImage(image)}>
                  <img
                    src={getImageUrl(image.id)}
                    alt={image.name}
                    loading="lazy"
                  />
                  <div className="image-info">
                    <div className="image-name">{image.name}</div>
                    <div className="click-hint">Click to view & listen</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {selectedImage && (
        <VisualizerModal
          image={selectedImage}
          onClose={() => setSelectedImage(null)}
          getImageUrl={getImageUrl}
          getAudioUrl={getAudioUrl}
        />
      )}
    </div>
  );
}

export default App;