
import React, { useEffect, useRef } from 'react';

interface VisualizerProps {
  isSpeaking: boolean;
  isListening: boolean;
}

const Visualizer: React.FC<VisualizerProps> = ({ isSpeaking, isListening }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationFrameId: number;
    let offset = 0;

    const render = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const centerX = canvas.width / 2;
      const centerY = canvas.height / 2;
      const baseRadius = 60;
      
      // Dynamic scaling based on state
      const pulse = Math.sin(Date.now() / 200) * 5;
      const radius = baseRadius + (isSpeaking || isListening ? pulse : 0);

      // Draw glowing central orb
      const gradient = ctx.createRadialGradient(centerX, centerY, 5, centerX, centerY, radius + 20);
      const color = isSpeaking ? '34, 211, 238' : isListening ? '34, 197, 94' : '100, 116, 139';
      gradient.addColorStop(0, `rgba(${color}, 1)`);
      gradient.addColorStop(0.5, `rgba(${color}, 0.3)`);
      gradient.addColorStop(1, 'transparent');
      
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(centerX, centerY, radius + 20, 0, Math.PI * 2);
      ctx.fill();

      // Cybernetic rings
      ctx.strokeStyle = `rgba(${color}, 0.5)`;
      ctx.lineWidth = 1;

      for (let i = 1; i <= 3; i++) {
        const ringRadius = radius + i * 15;
        const speed = i * 0.01;
        
        ctx.beginPath();
        ctx.arc(centerX, centerY, ringRadius, offset * speed, offset * speed + Math.PI * 1.5);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(centerX, centerY, ringRadius + 2, -offset * speed, -offset * speed + Math.PI * 0.5);
        ctx.stroke();
      }

      // Digital "data" particles around ring if active
      if (isSpeaking || isListening) {
        for (let i = 0; i < 8; i++) {
          const angle = (i * Math.PI * 2) / 8 + offset * 0.05;
          const px = centerX + Math.cos(angle) * (radius + 40);
          const py = centerY + Math.sin(angle) * (radius + 40);
          ctx.fillStyle = `rgba(${color}, 0.8)`;
          ctx.fillRect(px - 1, py - 1, 3, 3);
        }
      }

      offset += 1.5;
      animationFrameId = requestAnimationFrame(render);
    };

    render();
    return () => cancelAnimationFrame(animationFrameId);
  }, [isSpeaking, isListening]);

  return (
    <div className="relative w-64 h-64 flex items-center justify-center">
      <canvas
        ref={canvasRef}
        width={300}
        height={300}
        className="w-full h-full"
      />
    </div>
  );
};

export default Visualizer;
