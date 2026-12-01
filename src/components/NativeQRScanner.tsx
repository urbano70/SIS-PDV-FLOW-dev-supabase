import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { QrCode, Camera } from 'lucide-react';
import { motion } from 'motion/react';

interface NativeQRScannerProps {
  onTenantFound: (tenantId: string) => void;
}

function extractTenantFromQR(text: string): string | null {
  try {
    const url = new URL(text);
    const tenant = url.searchParams.get('tenant');
    if (tenant && /^[0-9a-f-]{36}$/.test(tenant)) return tenant;
  } catch {}
  // fallback: plain tenant UUID
  const match = text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  return match ? match[0] : null;
}

export default function NativeQRScanner({ onTenantFound }: NativeQRScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rafRef = useRef<number>(0);
  const streamRef = useRef<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);

  useEffect(() => {
    let disposed = false;

    async function startCamera() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (disposed) { stream.getTracks().forEach(t => t.stop()); return; }
        streamRef.current = stream;
        const video = videoRef.current!;
        video.srcObject = stream;
        await video.play();
        setScanning(true);
        scanLoop();
      } catch {
        setError('Não foi possível acessar a câmera. Verifique as permissões do aplicativo.');
      }
    }

    function scanLoop() {
      if (disposed) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || video.readyState < 2) {
        rafRef.current = requestAnimationFrame(scanLoop);
        return;
      }
      const ctx = canvas.getContext('2d')!;
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(imageData.data, imageData.width, imageData.height, { inversionAttempts: 'dontInvert' });
      if (code?.data) {
        const tenant = extractTenantFromQR(code.data);
        if (tenant) {
          disposed = true;
          try { localStorage.setItem('waiter_tenant_id', tenant); } catch {}
          streamRef.current?.getTracks().forEach(t => t.stop());
          onTenantFound(tenant);
          return;
        }
      }
      rafRef.current = requestAnimationFrame(scanLoop);
    }

    startCamera();
    return () => {
      disposed = true;
      cancelAnimationFrame(rafRef.current);
      streamRef.current?.getTracks().forEach(t => t.stop());
    };
  }, [onTenantFound]);

  if (error) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center space-y-4">
        <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center">
          <Camera size={28} className="text-red-500" />
        </div>
        <p className="text-sm text-red-600 max-w-xs">{error}</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-black flex flex-col">
      <div className="flex-1 relative overflow-hidden">
        <video
          ref={videoRef}
          className="absolute inset-0 w-full h-full object-cover"
          playsInline
          muted
        />
        <canvas ref={canvasRef} className="hidden" />

        {/* overlay com recorte central */}
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="relative w-64 h-64">
            <div className="absolute inset-0 border-2 border-white/30 rounded-2xl" />
            {/* cantos */}
            {['top-0 left-0', 'top-0 right-0', 'bottom-0 left-0', 'bottom-0 right-0'].map((pos, i) => (
              <div key={i} className={`absolute ${pos} w-8 h-8`}>
                <div className={`absolute w-full h-0.5 bg-white ${i < 2 ? 'top-0' : 'bottom-0'}`} />
                <div className={`absolute h-full w-0.5 bg-white ${i % 2 === 0 ? 'left-0' : 'right-0'}`} />
              </div>
            ))}
            {scanning && (
              <motion.div
                className="absolute left-0 right-0 h-0.5 bg-green-400 shadow-[0_0_8px_2px_#4ade80]"
                animate={{ top: ['10%', '90%', '10%'] }}
                transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
              />
            )}
          </div>
        </div>
      </div>

      <div className="bg-[#141414] px-6 py-8 text-center space-y-2">
        <div className="flex items-center justify-center gap-2 text-white">
          <QrCode size={20} />
          <span className="font-serif italic text-lg">Escanear QR do Estabelecimento</span>
        </div>
        <p className="text-white/50 text-xs">
          Aponte a câmera para o QR code exibido na aba Garçom do painel administrativo
        </p>
      </div>
    </div>
  );
}
