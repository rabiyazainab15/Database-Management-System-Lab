CREATE DATABASE ViewLabDB;
USE ViewLabDB;
CREATE TABLE Student (
    StudentID INT PRIMARY KEY,
    StudentName VARCHAR(50),
    Department VARCHAR(50),
    Marks INT
);

CREATE TABLE Enrollment (
    EnrollmentID INT PRIMARY KEY,
    StudentID INT,
    CourseName VARCHAR(50),
    Fee INT,
    FOREIGN KEY (StudentID) REFERENCES Student(StudentID)
);
INSERT INTO Student VALUES
(1, 'Ali', 'Computer Science', 85),
(2, 'Sara', 'Information Technology', 92),
(3, 'Ahmed', 'Computer Science', 74),
(4, 'Ayesha', 'Software Engineering', 88),
(5, 'Hina', 'Information Technology', 67),
(6, 'Usman', 'Software Engineering', 79);
INSERT INTO Enrollment VALUES
(101, 1, 'Database Systems', 15000),
(102, 2, 'Machine Learning', 18000),
(103, 1, 'Web Development', 12000),
(104, 3, 'Database Systems', 15000),
(105, 5, 'Cyber Security', 20000);
CREATE VIEW StudentBasicInfo AS
SELECT StudentID, StudentName, Department
FROM Student;
CREATE VIEW TopStudents AS
SELECT StudentID, StudentName, Marks
FROM Student
WHERE Marks >= 85;
SELECT * FROM StudentBasicInfo;
SELECT * FROM TopStudents;
SELECT *
FROM StudentBasicInfo
WHERE Department = 'Computer Science';
CREATE OR REPLACE VIEW StudentBasicInfo AS
SELECT StudentID, StudentName, Department, Marks
FROM Student;
CREATE VIEW StudentNameView AS
SELECT StudentID, StudentName
FROM Student;
UPDATE StudentNameView
SET StudentName = 'Ali Khan'
WHERE StudentID = 1;
SELECT * FROM StudentNameView;

SELECT * FROM Student;
CREATE VIEW StudentCourseView AS
SELECT
    Student.StudentName,
    Enrollment.CourseName,
    Enrollment.Fee
FROM Student
INNER JOIN Enrollment
ON Student.StudentID = Enrollment.StudentID;
SHOW FULL TABLES
WHERE TABLE_TYPE = 'VIEW';
DROP VIEW TopStudents;
SELECT * FROM Student;































SELECT * FROM Student;
SELECT * FROM Enrollment;
CREATE VIEW  StudentDetails AS
SELECT STD_ID, Std_Name, Department
FROM Student;
CREATE VIEW HighScoringStudents AS
SELECT STD_ID, Std_Name, Marks
FROM Student
WHERE Marks >= 80;
SELECT * FROM StudentDetails;
SELECT * FROM HighScoringStudents;
SELECT Std_Name, Marks
FROM HighScoringStudents
ORDER BY Marks DESC;
CREATE OR REPLACE VIEW  StudentDetails AS
SELECT STD_ID, Std_Name, Department, Marks
FROM Student;
ALTER VIEW HighScoringStudents AS
SELECT STD_ID, Std_Name, Marks
FROM Student
WHERE Marks >= 85;
CREATE VIEW StudentMarks AS
SELECT STD_ID, Std_Name, Marks 
FROM Student;
UPDATE StudentMarks
SET Marks = 90
WHERE STD_ID = 1;
SELECT * FROM StudentMarks;
SELECT * FROM Student;
CREATE VIEW StudentEnrollmentView AS
SELECT Student.Std_Name, Student.Department,
Enrollment.CourseName, Enrollment.Fee
FROM Student
INNER JOIN Enrollment 
ON Student.STD_ID = Enrollment.STD_ID;
SELECT * FROM StudentEnrollmentView;
DROP VIEW StudentEnrollmentView;
DROP VIEW IF EXISTS StudentDetails, HighScoringStudents;
SHOW FULL TABLES
WHERE TABLE_TYPE = 'VIEW';
SHOW CREATE VIEW StudentMarks;

