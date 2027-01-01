package app.kapatch;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.SurfaceTexture;
import android.graphics.drawable.GradientDrawable;
import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.util.Size;
import android.view.Gravity;
import android.view.Surface;
import android.view.TextureView;
import android.view.View;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.widget.FrameLayout;
import java.util.Collections;

/** The back camera's picture, in a square, and what's in the square for screens.js to find a code in. For a screen that's upright. */
@SuppressLint("ViewConstructor")
abstract class Camera extends FrameLayout implements TextureView.SurfaceTextureListener {
    private static final int SIZE = 480, LOOK_MS = 150;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final TextureView view;
    private CameraDevice device;
    private Surface surface;
    private float tall = 16f / 9; // the picture's sides
    private boolean opening, ended;

    /** SIZE times SIZE bytes of gray, in base64. Call look() for the next. */
    abstract void seen(String gray, int size);
    abstract void failed();

    Camera(Context c) {
        super(c);
        GradientDrawable box = new GradientDrawable();
        box.setColor(Color.BLACK);
        box.setCornerRadius(Ui.dp(c, 4));
        setBackground(box);
        setClipToOutline(true);
        setContentDescription("Camera");
        view = new TextureView(c);
        addView(view, new LayoutParams(-1, -1, Gravity.CENTER));
    }

    /** Once it may be used. */
    void start() {
        ended = false;
        if (view.isAvailable()) open(view.getSurfaceTexture()); else view.setSurfaceTextureListener(this);
    }

    @SuppressLint("MissingPermission")
    private void open(SurfaceTexture texture) {
        if (ended || opening || device != null) return;
        opening = true;
        try {
            CameraManager manager = (CameraManager) getContext().getSystemService(Context.CAMERA_SERVICE);
            String id = null;
            for (String one : manager.getCameraIdList()) {
                Integer faces = manager.getCameraCharacteristics(one).get(CameraCharacteristics.LENS_FACING);
                if (id == null || (faces != null && faces == CameraCharacteristics.LENS_FACING_BACK)) { id = one; if (faces != null && faces == CameraCharacteristics.LENS_FACING_BACK) break; }
            }
            if (id == null) { fail(); return; }
            CameraCharacteristics about = manager.getCameraCharacteristics(id);
            Size best = null; // the nearest to 1280 x 720
            StreamConfigurationMap map = about.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
            for (Size one : map.getOutputSizes(SurfaceTexture.class)) if (best == null || off(one) < off(best)) best = one;
            Size size = best;
            tall = (float) best.getWidth() / best.getHeight();
            fit();
            surface = new Surface(texture);
            CaptureRequest.Builder[] request = {null};
            manager.openCamera(id, new CameraDevice.StateCallback() {
                @Override
                public void onOpened(CameraDevice opened) {
                    device = opened;
                    opening = false;
                    if (ended) { end(); return; }
                    try {
                        texture.setDefaultBufferSize(size.getWidth(), size.getHeight()); // only now: a new layout sets it to the view's
                        request[0] = opened.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
                        request[0].addTarget(surface);
                        request[0].set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE);
                        opened.createCaptureSession(Collections.singletonList(surface), new CameraCaptureSession.StateCallback() {
                            @Override
                            public void onConfigured(CameraCaptureSession session) {
                                if (ended) return;
                                try { session.setRepeatingRequest(request[0].build(), null, main); look(); } catch (CameraAccessException | RuntimeException e) { fail(); }
                            }
                            @Override public void onConfigureFailed(CameraCaptureSession session) { fail(); }
                        }, main);
                    } catch (CameraAccessException | RuntimeException e) { fail(); }
                }
                @Override public void onDisconnected(CameraDevice lost) { device = lost; fail(); }
                @Override public void onError(CameraDevice lost, int error) { device = lost; fail(); }
            }, main);
        } catch (CameraAccessException | RuntimeException e) {
            android.util.Log.w("KaPatch", "camera", e);
            fail();
        }
    }
    private static int off(Size size) { return Math.abs(size.getWidth() - 1280) + Math.abs(size.getHeight() - 720); }

    /** The texture is drawn over all of its view, so the view has the picture's shape, and the square shows its middle. */
    private void fit() {
        LayoutParams at = new LayoutParams(-1, Math.round(getWidth() * tall), Gravity.CENTER);
        view.setLayoutParams(at);
    }

    void look() {
        main.postDelayed(() -> {
            if (ended || device == null) return;
            int high = Math.round(SIZE * tall);
            Bitmap all = view.getBitmap(SIZE, high);
            if (all == null) { look(); return; }
            int[] pixels = new int[SIZE * SIZE];
            all.getPixels(pixels, 0, SIZE, 0, (high - SIZE) / 2, SIZE, SIZE);
            all.recycle();
            byte[] gray = new byte[pixels.length];
            for (int i = 0; i < pixels.length; i++) { int p = pixels[i]; gray[i] = (byte) ((77 * (p >> 16 & 255) + 150 * (p >> 8 & 255) + 29 * (p & 255)) >> 8); }
            seen(Base64.encodeToString(gray, Base64.NO_WRAP), SIZE);
        }, LOOK_MS);
    }

    private void fail() { if (!ended) { end(); failed(); } }

    void end() {
        ended = true;
        opening = false;
        if (device != null) device.close();
        device = null;
    }

    @Override protected void onDetachedFromWindow() { super.onDetachedFromWindow(); end(); }
    @Override public void onSurfaceTextureAvailable(SurfaceTexture texture, int w, int h) { open(texture); }
    @Override public void onSurfaceTextureSizeChanged(SurfaceTexture texture, int w, int h) {}
    @Override public boolean onSurfaceTextureDestroyed(SurfaceTexture texture) { end(); return true; }
    @Override public void onSurfaceTextureUpdated(SurfaceTexture texture) {}
}
