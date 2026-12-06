-- Which side of the screen a kid's joystick sits on (#165): left unless a grown-up chose right.
ALTER TABLE profiles ADD COLUMN joystick_right boolean NOT NULL DEFAULT false;
