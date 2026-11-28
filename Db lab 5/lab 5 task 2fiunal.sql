CREATE DATABASE LMSDB;
USE LMSDB;
CREATE TABLE CourseEnrollment (
    EnrollmentID INT PRIMARY KEY,
    CourseName VARCHAR(50),
    InstructorName VARCHAR(50),
    StudentName VARCHAR(50),
    EnrollmentStatus VARCHAR(50),
    Fee INT
);
INSERT INTO CourseEnrollment VALUES
(1,'Database','Dr Ahmad','Ali','Active',30000),
(2,'Database','Dr Ahmad','Sara','Active',30000),
(3,'Database','Dr Ahmad','Ahmed','Active',30000),
(4,'OOP','Dr Khan','Usman','Active',25000),
(5,'OOP','Dr Khan','Hina','Active',25000),
(6,'Networks','Dr Ali','Hamza','Active',35000),
(7,'Networks','Dr Ali','Ayesha','Active',35000),
(8,'Networks','Dr Ali','Zara','Active',35000),
(9,'AI','Dr Bilal','Fatima','Active',40000),
(10,'AI','Dr Bilal','Bilal','Active',40000);
SELECT CourseName, COUNT(*) AS TotalStudents
FROM CourseEnrollment
GROUP BY CourseName;
SELECT CourseName, SUM(Fee) AS TotalFee
FROM CourseEnrollment
GROUP BY CourseName;
SELECT CourseName, AVG(Fee) AS AverageFee
FROM CourseEnrollment
GROUP BY CourseName;
SELECT CourseName, MAX(Fee) AS HighestFee
FROM CourseEnrollment
GROUP BY CourseName;
SELECT CourseName, MIN(Fee) AS LowestFee
FROM CourseEnrollment
GROUP BY CourseName;
SELECT CourseName, COUNT(*) AS TotalStudents
FROM CourseEnrollment
GROUP BY CourseName
HAVING COUNT(*) > 2;
SELECT CourseName, SUM(Fee) AS TotalFee
FROM CourseEnrollment
GROUP BY CourseName
HAVING SUM(Fee) > 100000;