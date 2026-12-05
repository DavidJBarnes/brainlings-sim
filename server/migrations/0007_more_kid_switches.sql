-- More grown-up switches per kid (#161): the Stop button in Try, the Camera button and the Sound
-- button. Off to start with, like Build and Teach.
ALTER TABLE profiles ADD COLUMN can_stop boolean NOT NULL DEFAULT false;
ALTER TABLE profiles ADD COLUMN can_camera boolean NOT NULL DEFAULT false;
ALTER TABLE profiles ADD COLUMN can_sound boolean NOT NULL DEFAULT false;
